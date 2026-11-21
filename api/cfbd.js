// Serverless proxy for the CollegeFootballData API.
// Keeps CFB_API_KEY server-side so it never ships in the client bundle.
// The browser calls /api/cfbd/<cfbd-path>?<query>; vercel.json rewrites that to
// this function with the CFBD path in `proxyPath` plus the original query params.
//
// CFBD bills every call against a monthly quota, and when it runs out every
// page on the site goes blank. So each response is kept for as long as its
// data can still change (freshnessFor, below), in three layers:
//
//   1. Vercel's CDN, via s-maxage. A hit there never reaches this function.
//   2. Vercel's Runtime Cache, shared by every instance of this function and
//      kept across cold starts and deploys.
//   3. This instance's memory, which saves the round trip to (2).
//
// Copies are kept for 30 days, well past fresh: when CFBD fails (quota spent,
// outage), the last good copy is served in place of the error.
//
// To throw everything away (say CFBD corrected a game after we cached it):
// `vercel cache purge`, or bump CACHE_NAMESPACE.
const { createHash } = require('node:crypto');
const { getCache, waitUntil } = require('@vercel/functions');

const CFBD_BASE = 'https://api.collegefootballdata.com';
const CACHE_NAMESPACE = 'cfbd-v1';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// How long a response stays fresh, in seconds, by what it holds.
const TTL = {
  live: 5 * MINUTE, // a game that isn't final: it may be in progress
  settling: 30 * MINUTE, // a game final less than a day: CFBD's post-game numbers still land
  season: 30 * MINUTE, // current-season schedules and aggregates (SP+, PPA, season stats)
  reference: DAY, // the team list, recruiting talent, returning production
  final: 7 * DAY, // a game final a day or more, or anything from a past season
};
// An empty answer can be a gap CFBD backfills later, so it's rechecked daily
// however settled the game is.
const EMPTY_MAX = DAY;
// How long a copy is kept to fall back on when CFBD fails.
const KEEP_FOR = 30 * DAY;
// How long the CDN holds a fallback copy before asking again.
const STALE_RETRY = MINUTE;

const REFERENCE_PATHS = new Set(['teams', 'talent', 'player/returning', 'conferences', 'venues']);

// The season a moment belongs to. Bowls and the title game run into January,
// so January still belongs to the previous year's season.
const currentSeason = (now) => {
  const date = new Date(now);
  return date.getUTCMonth() === 0 ? date.getUTCFullYear() - 1 : date.getUTCFullYear();
};

const isPastSeason = (params, now) => {
  const year = parseInt(params.get('year'), 10);
  return year > 0 && year < currentSeason(now);
};

// A game's freshness, from its row on CFBD's /games endpoint.
const gameFreshness = (game, now) => {
  if (!game || game.completed !== true) return TTL.live;
  const kickoff = Date.parse(game.startDate ?? game.start_date);
  if (!Number.isFinite(kickoff) || now - kickoff < DAY * 1000) return TTL.settling;
  return TTL.final;
};

// The games a team-week response covers, at most a few. Plays and advanced
// stats name their game as gameId (or game_id); box-score rows are the game,
// so theirs is plain id. A play's own id is the play's, so it's never read.
const gameIdsIn = (path, rows) => {
  const ids = new Set();
  for (const row of rows) {
    const id = row?.gameId ?? row?.game_id ?? (path === 'games/teams' ? row?.id : undefined);
    if (id != null) ids.add(String(id));
    if (ids.size === 3) break;
  }
  return [...ids];
};

const isEmpty = (body) =>
  body == null ||
  (Array.isArray(body) ? body.length === 0 : typeof body === 'object' && Object.keys(body).length === 0);

/**
 * How many seconds a successful response stays fresh. `lookupGame(id)`
 * resolves a game's /games row (or null), for requests scoped to one game.
 */
const freshnessFor = async (path, params, body, now, lookupGame) => {
  const ttl = await baseFreshness(path, params, body, now, lookupGame);
  return isEmpty(body) ? Math.min(ttl, EMPTY_MAX) : ttl;
};

const baseFreshness = async (path, params, body, now, lookupGame) => {
  if (isPastSeason(params, now)) return TTL.final;
  if (REFERENCE_PATHS.has(path)) return TTL.reference;

  const rows = Array.isArray(body) ? body : [];

  // One game by id: /games describes it, anything else asks /games about it.
  if (path === 'games' && params.has('id')) return gameFreshness(rows[0], now);
  if (params.has('gameId')) return gameFreshness(await lookupGame(params.get('gameId')), now);

  // One team's week: as fresh as the least settled game in it.
  if (params.has('week') && params.has('team')) {
    const games = path === 'games' ? rows : await Promise.all(gameIdsIn(path, rows).map(lookupGame));
    if (games.length === 0) return TTL.season;
    return Math.min(...games.map((game) => gameFreshness(game, now)));
  }

  return TTL.season;
};

// ---------------------------------------------------------------------------
// Cache layers. An entry is { key, text, fetchedAt, freshFor }: the upstream
// JSON as text (sent as-is, and far smaller in memory than the parsed form),
// when it was fetched (ms), and how long it stays fresh (s).

const isFresh = (entry, now) => now - entry.fetchedAt < entry.freshFor * 1000;

const isEntry = (value, key) =>
  value != null &&
  value.key === key &&
  typeof value.text === 'string' &&
  Number.isFinite(value.fetchedAt) &&
  Number.isFinite(value.freshFor);

// Layer 3: this instance's memory, oldest first, bounded by count and size.
const MEMORY_MAX_ENTRIES = 500;
const MEMORY_MAX_CHARS = 64 * 1024 * 1024;
const memory = new Map();
let memoryChars = 0;

const remember = (entry) => {
  const prior = memory.get(entry.key);
  if (prior) {
    memory.delete(entry.key);
    memoryChars -= prior.text.length;
  }
  memory.set(entry.key, entry);
  memoryChars += entry.text.length;
  for (const [key, old] of memory) {
    if (memory.size <= MEMORY_MAX_ENTRIES && memoryChars <= MEMORY_MAX_CHARS) break;
    memory.delete(key);
    memoryChars -= old.text.length;
  }
};

// Layer 2: the Runtime Cache. Its default key hash is 32 bits, and with
// thousands of team/game URLs two would eventually collide and one would be
// served the other's data, hence SHA-256 (and the key check in isEntry).
// Off Vercel, getCache quietly falls back to an in-memory map. Its client
// swallows its own errors (a failed read is a miss), but a throw from it is
// caught here too: the shared layer is an optimization, never a dependency.
let shared;
const sharedCache = () => {
  if (shared === undefined) {
    try {
      shared = getCache({
        namespace: CACHE_NAMESPACE,
        keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
      });
    } catch (error) {
      console.error('Runtime cache unavailable:', error);
      shared = null;
    }
  }
  return shared;
};

const readShared = async (key) => {
  try {
    const value = await sharedCache()?.get(key);
    return isEntry(value, key) ? value : null;
  } catch (error) {
    console.error('Runtime cache read failed:', error);
    return null;
  }
};

const writeShared = (entry) => {
  const cache = sharedCache();
  if (!cache) return;
  const write = Promise.resolve()
    .then(() => cache.set(entry.key, entry, { ttl: KEEP_FOR }))
    .catch((error) => console.error('Runtime cache write failed:', error));
  // Let the response go out now and the write finish after it.
  try {
    waitUntil(write);
  } catch {
    // No request context (local runs): the write simply finishes on its own.
  }
};

// The freshest copy any layer holds, fresh or not.
const recall = async (key, now) => {
  const local = memory.get(key);
  if (local && isFresh(local, now)) return local;
  const remote = await readShared(key);
  if (remote && (!local || remote.fetchedAt > local.fetchedAt)) {
    remember(remote);
    return remote;
  }
  return local ?? null;
};

const store = (entry) => {
  remember(entry);
  writeShared(entry);
};

// ---------------------------------------------------------------------------
// Fetching.

const cacheKeyFor = (path, params) => {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
};

const fetchUpstream = async (path, params) => {
  const query = params.toString();
  const response = await fetch(`${CFBD_BASE}/${path}${query ? `?${query}` : ''}`, {
    headers: {
      Authorization: `Bearer ${process.env.CFB_API_KEY.trim()}`,
      Accept: 'application/json',
    },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = undefined; // not JSON, e.g. an HTML error page
  }
  return {
    ok: response.ok,
    status: response.status,
    text,
    body,
    contentType: response.headers.get('content-type'),
  };
};

// Concurrent requests for one key share a single upstream call.
const inflight = new Map();

/**
 * Resolve a CFBD request through the cache. Returns { entry, state } with
 * state HIT, MISS or STALE (a kept copy served because CFBD failed), or
 * { error } carrying CFBD's own failure when there's no copy to fall back on.
 */
const load = async (path, params) => {
  const key = cacheKeyFor(path, params);
  const cached = await recall(key, Date.now());
  if (cached && isFresh(cached, Date.now())) return { entry: cached, state: 'HIT' };

  let pending = inflight.get(key);
  if (!pending) {
    pending = refresh(path, params, key, cached).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
};

// A game's /games row, through the same cache: the page asks for that row
// itself (the box score does), so in practice the lookup costs nothing extra.
const lookupGame = async (id) => {
  const result = await load('games', new URLSearchParams({ id: String(id) }));
  if (!result.entry) return null;
  try {
    const rows = JSON.parse(result.entry.text);
    return Array.isArray(rows) ? rows[0] ?? null : null;
  } catch {
    return null;
  }
};

const refresh = async (path, params, key, cached) => {
  const lookups = new Map();
  const lookup = (id) => {
    const gameId = String(id);
    if (!lookups.has(gameId)) lookups.set(gameId, lookupGame(gameId).catch(() => null));
    return lookups.get(gameId);
  };
  // A game-scoped request will need the game's state: ask alongside the fetch
  // rather than after it.
  if (params.has('gameId') && !isPastSeason(params, Date.now()) && !REFERENCE_PATHS.has(path)) {
    lookup(params.get('gameId'));
  }

  let upstream;
  try {
    upstream = await fetchUpstream(path, params);
  } catch (error) {
    console.error(`CFBD unreachable for ${key}:`, error);
    if (cached) return { entry: cached, state: 'STALE' };
    return { error: { status: 502, json: { error: 'Failed to reach data provider' } } };
  }

  if (!upstream.ok || upstream.body === undefined) {
    if (cached) {
      console.warn(
        `CFBD answered ${upstream.status} for ${key}; serving the copy from ${new Date(cached.fetchedAt).toISOString()}`,
      );
      return { entry: cached, state: 'STALE' };
    }
    return { error: { status: upstream.status, text: upstream.text, contentType: upstream.contentType } };
  }

  const now = Date.now();
  let freshFor;
  try {
    freshFor = await freshnessFor(path, params, upstream.body, now, lookup);
  } catch (error) {
    // A bug in the policy costs freshness, never the response.
    console.error(`Freshness policy failed for ${key}:`, error);
    freshFor = TTL.live;
  }
  const entry = { key, text: upstream.text || 'null', fetchedAt: now, freshFor };
  store(entry);
  return { entry, state: 'MISS' };
};

// ---------------------------------------------------------------------------

const respond = (res, { entry, state }) => {
  const age = Math.floor((Date.now() - entry.fetchedAt) / 1000);
  // The CDN keeps a fresh copy only for what's left of its freshness, and a
  // fallback copy just long enough to stop every visitor retrying CFBD.
  const cdnFor = state === 'STALE' ? STALE_RETRY : Math.max(1, entry.freshFor - age);
  const revalidateFor = state === 'STALE' ? STALE_RETRY : Math.max(10 * MINUTE, entry.freshFor);
  res.setHeader('Cache-Control', `public, s-maxage=${cdnFor}, stale-while-revalidate=${revalidateFor}`);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Proxy-Cache', state);
  res.setHeader('X-Proxy-Fresh-For', String(entry.freshFor));
  return res.status(200).send(entry.text);
};

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.CFB_API_KEY) {
    console.error('Missing CFB_API_KEY environment variable');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  // proxyPath is injected by the vercel.json rewrite; everything else is the
  // caller's original query string. The CFBD host is fixed, so a malicious
  // proxyPath can only ever resolve to a path under CFBD.
  const { proxyPath, ...rest } = req.query;
  const path = (Array.isArray(proxyPath) ? proxyPath.join('/') : proxyPath || '').replace(/^\/+/, '');
  if (!path) {
    return res.status(400).json({ error: 'Invalid proxy path' });
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(rest)) {
    if (Array.isArray(value)) value.forEach((v) => params.append(key, v));
    else if (value != null) params.append(key, value);
  }

  const result = await load(path, params);
  if (result.entry) return respond(res, result);

  // No copy to fall back on: pass CFBD's failure through, uncached.
  const { error } = result;
  res.setHeader('X-Proxy-Cache', 'MISS');
  if (error.json) return res.status(error.status).json(error.json);
  if (error.contentType) res.setHeader('Content-Type', error.contentType);
  return res.status(error.status).send(error.text);
};

// For scripts/check-proxy-cache.mjs.
module.exports.internals = {
  TTL,
  EMPTY_MAX,
  currentSeason,
  freshnessFor,
  reset({ sharedCache: replacement } = {}) {
    memory.clear();
    memoryChars = 0;
    inflight.clear();
    shared = replacement === undefined ? undefined : replacement;
  },
};
