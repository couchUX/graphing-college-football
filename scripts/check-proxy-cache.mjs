/**
 * Locks down how long the /api/cfbd proxy keeps CFBD's answers, and that it
 * falls back to its last good copy when CFBD fails.
 *
 * Every CFBD call counts against a monthly quota, and in Nov 2026 the site
 * spent it: the team search came up empty and every chart with it. The
 * proxy's freshness rules are the fix, and a wrong rule fails quietly either
 * way: too short and the quota drains again, too long and a live game stops
 * updating. Nothing in the build checks them, so this does, against the real
 * handler with CFBD, the clock and the Runtime Cache stubbed out.
 *
 *   node scripts/check-proxy-cache.mjs
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

process.env.CFB_API_KEY = 'test-key';
// Use the package's in-memory Runtime Cache without its "unavailable" warning.
process.env.RUNTIME_CACHE_DISABLE_BUILD_CACHE = 'true';

// The proxy logs every CFBD failure, and this script causes plenty on
// purpose. Keep the output to the verdict.
const report = console.error.bind(console);
console.error = () => {};
console.warn = () => {};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
let clock = Date.parse('2026-11-21T18:00:00Z');
Date.now = () => clock;

// --- A stub CFBD: routes keyed by "path?query", each { status, body } -------
const routes = new Map();
const calls = [];
let unreachable = false;
globalThis.fetch = async (url, init) => {
  const { pathname, search } = new URL(url);
  const key = pathname.slice(1) + search;
  calls.push(key);
  if (init?.headers?.Authorization !== 'Bearer test-key') throw new Error('proxy sent no key');
  if (unreachable) throw new TypeError('fetch failed');
  const route = routes.get(key);
  if (!route) return new Response('{"message":"no route"}', { status: 404 });
  const isText = typeof route.body === 'string';
  return new Response(isText ? route.body : JSON.stringify(route.body), {
    status: route.status ?? 200,
    headers: { 'content-type': route.type ?? 'application/json' },
  });
};

const handler = require('../api/cfbd.js');
const { TTL, EMPTY_MAX, currentSeason, freshnessFor, reset } = handler.internals;

const fakeShared = () => {
  const store = new Map();
  return {
    store,
    get: async (key) => (store.has(key) ? JSON.parse(store.get(key)) : null),
    set: async (key, value) => void store.set(key, JSON.stringify(value)),
    delete: async (key) => void store.delete(key),
    expireTag: async () => {},
  };
};

const call = async (path, query = '') => {
  const res = {
    statusCode: 0,
    headers: {},
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    json(value) {
      this.body = JSON.stringify(value);
      return this;
    },
    send(text) {
      this.body = text;
      return this;
    },
  };
  await handler({ method: 'GET', query: { proxyPath: path, ...Object.fromEntries(new URLSearchParams(query)) } }, res);
  return res;
};
const settle = () => new Promise((done) => setImmediate(done));
const sMaxAge = (res) => Number(/s-maxage=(\d+)/.exec(res.headers['cache-control'] ?? '')?.[1]);

let failures = 0;
let total = 0;
const check = (label, actual, expected) => {
  total += 1;
  if (actual !== expected) {
    failures += 1;
    report(`✗ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
};

// --- The season boundary -----------------------------------------------------
check('a January bowl belongs to last season', currentSeason(Date.parse('2027-01-15T00:00:00Z')), 2026);
check('February starts the new season', currentSeason(Date.parse('2027-02-01T00:00:00Z')), 2027);
check('late November is this season', currentSeason(clock), 2026);

// --- Freshness, rule by rule -------------------------------------------------
const final = { id: 9, completed: true, startDate: new Date(clock - 3 * DAY_MS).toISOString() };
const justFinal = { id: 9, completed: true, startDate: new Date(clock - 5 * HOUR_MS).toISOString() };
const inProgress = { id: 9, completed: false, startDate: new Date(clock - HOUR_MS).toISOString() };

const freshness = async (label, path, query, body, expected, { game = null, expectLookups } = {}) => {
  const looked = [];
  const lookup = async (id) => {
    looked.push(String(id));
    return game;
  };
  check(label, await freshnessFor(path, new URLSearchParams(query), body, clock, lookup), expected);
  if (expectLookups) check(`${label} (games looked up)`, looked.join(','), expectLookups.join(','));
};

await freshness('the team list', 'teams', '', [{ school: 'Alabama' }], TTL.reference);
await freshness('recruiting talent', 'talent', 'year=2026', [{ school: 'Alabama' }], TTL.reference);
await freshness('a past season', 'games', 'year=2025&team=Alabama', [final], TTL.final);
await freshness('this season\'s schedule', 'games', 'year=2026&team=Alabama', [final, inProgress], TTL.season);
await freshness('this season\'s SP+', 'ratings/sp', 'year=2026', [{ team: 'Alabama' }], TTL.season);
await freshness('no year is not year 0', 'ratings/sp', 'team=Alabama', [{ year: 2014 }], TTL.season);
await freshness('a junk year is not past', 'ppa/teams', 'year=abc', [{ team: 'Alabama' }], TTL.season);

await freshness('a game final for days', 'games', 'id=9', [final], TTL.final);
await freshness('a game final for hours', 'games', 'id=9', [justFinal], TTL.settling);
await freshness('a game in progress', 'games', 'id=9', [inProgress], TTL.live);
await freshness('a game CFBD has no row for', 'games', 'id=9', [], TTL.live);

await freshness('plays for a final game', 'plays', 'gameId=9', [{ id: 'p1' }], TTL.final, { game: final, expectLookups: ['9'] });
await freshness('plays for a game in progress', 'plays', 'gameId=9', [{ id: 'p1' }], TTL.live, { game: inProgress });
await freshness('plays when the lookup fails', 'plays', 'gameId=9', [{ id: 'p1' }], TTL.live, { game: null });
await freshness('win probability, just final', 'metrics/wp', 'gameId=9', [{ playId: 'p1' }], TTL.settling, { game: justFinal });
await freshness(
  'advanced stats for one game',
  'stats/game/advanced',
  'year=2026&week=12&seasonType=regular&gameId=9',
  [{ gameId: 9 }],
  TTL.final,
  { game: final, expectLookups: ['9'] },
);
await freshness(
  'a past-season game needs no lookup',
  'stats/game/advanced',
  'year=2024&week=3&seasonType=regular&gameId=9',
  [{ gameId: 9 }],
  TTL.final,
  { game: inProgress, expectLookups: [] },
);

const week = 'seasonType=regular&year=2026&team=Alabama&week=12';
await freshness('a box score by week', 'games/teams', week, [{ id: 9, teams: [] }], TTL.final, {
  game: final,
  expectLookups: ['9'],
});
await freshness('plays by week read gameId, not the play id', 'plays', week, [{ id: 'p1', gameId: 9 }, { id: 'p2', gameId: 9 }], TTL.final, {
  game: final,
  expectLookups: ['9'],
});
await freshness('plays by week read game_id too', 'plays', week, [{ id: 'p1', game_id: 9 }], TTL.live, {
  game: inProgress,
  expectLookups: ['9'],
});
await freshness('plays by week with no game named', 'plays', week, [{ id: 'p1' }], TTL.season, { expectLookups: [] });
await freshness('/games by week reads its own rows', 'games', week, [final], TTL.final, { expectLookups: [] });

await freshness('an empty answer for a final game is rechecked daily', 'plays', 'gameId=9', [], EMPTY_MAX, { game: final });
await freshness('an empty past season is rechecked daily', 'games', 'year=2024&team=Nowhere', [], EMPTY_MAX);

// --- The handler, end to end -------------------------------------------------
let shared = fakeShared();
reset({ sharedCache: shared });

routes.set('teams', { body: [{ school: 'Alabama' }] });
let res = await call('teams');
check('first ask goes to CFBD', res.headers['x-proxy-cache'], 'MISS');
check('…and is cached at the CDN for its freshness', sMaxAge(res), TTL.reference);
check('…and comes back intact', res.body, JSON.stringify([{ school: 'Alabama' }]));
check('…as JSON', res.headers['content-type'], 'application/json; charset=utf-8');
await settle();
check('…and lands in the shared cache', shared.store.has('teams'), true);

clock += HOUR_MS;
const before = calls.length;
res = await call('teams');
check('a second ask is a hit', res.headers['x-proxy-cache'], 'HIT');
check('…with no CFBD call', calls.length, before);
check('…and the CDN keeps it only for what\'s left', sMaxAge(res), TTL.reference - 3600);

// CFBD's quota runs out after the copy has gone stale.
clock += 2 * DAY_MS;
routes.set('teams', { status: 429, body: { message: 'Monthly call quota exceeded.' } });
res = await call('teams');
check('quota spent, copy on hand: still a 200', res.statusCode, 200);
check('…marked stale', res.headers['x-proxy-cache'], 'STALE');
check('…serving the old copy', res.body, JSON.stringify([{ school: 'Alabama' }]));
check('…which the CDN holds only a minute', sMaxAge(res), 60);

routes.set('venues', { status: 429, body: { message: 'Monthly call quota exceeded.' } });
res = await call('venues');
check('quota spent, no copy: CFBD\'s status passes through', res.statusCode, 429);
check('…with its message', res.body, JSON.stringify({ message: 'Monthly call quota exceeded.' }));
check('…uncached', res.headers['cache-control'], undefined);

routes.set('conferences', { status: 503, body: '<html>503</html>', type: 'text/html' });
res = await call('conferences');
check('an HTML error page passes through', res.statusCode, 503);
check('…as HTML', res.headers['content-type'], 'text/html');

unreachable = true;
res = await call('calendar', 'year=2026');
check('CFBD unreachable, no copy: 502', res.statusCode, 502);
res = await call('teams');
check('CFBD unreachable, copy on hand: served', res.headers['x-proxy-cache'], 'STALE');
unreachable = false;

// A game's plays look the game up once, and the page's own ask for that game
// then hits the copy the lookup made.
routes.set('plays?gameId=77', { body: [{ id: 'p1', gameId: 77 }] });
routes.set('games?id=77', { body: [{ ...final, id: 77 }] });
calls.length = 0;
res = await call('plays', 'gameId=77');
check('plays of a final game are kept a week', res.headers['x-proxy-fresh-for'], String(TTL.final));
check('…after one look at the game', calls.filter((key) => key === 'games?id=77').length, 1);
res = await call('games', 'id=77');
check('…whose row is then a hit', res.headers['x-proxy-cache'], 'HIT');
check('…with no second call', calls.filter((key) => key === 'games?id=77').length, 1);

routes.set('plays?gameId=78', { body: [{ id: 'p1', gameId: 78 }] });
routes.set('games?id=78', { body: [{ ...inProgress, id: 78 }] });
res = await call('plays', 'gameId=78');
check('plays of a live game stay at five minutes', sMaxAge(res), TTL.live);

// Two visitors at once share one CFBD call.
routes.set('games?year=2026&team=Texas', { body: [final] });
calls.length = 0;
await Promise.all([call('games', 'year=2026&team=Texas'), call('games', 'year=2026&team=Texas')]);
check('concurrent asks share one call', calls.length, 1);

// A new instance (empty memory) reads what another one stored.
routes.set('teams', { body: [{ school: 'Alabama' }] });
clock += 3 * DAY_MS; // past the stale copy
await call('teams');
await settle();
reset({ sharedCache: shared });
calls.length = 0;
res = await call('teams');
check('a fresh instance hits the shared cache', res.headers['x-proxy-cache'], 'HIT');
check('…without calling CFBD', calls.length, 0);

// An entry filed under the wrong key (a hash collision) is never served.
shared.store.set('venues', JSON.stringify({ key: 'teams', text: '"wrong"', fetchedAt: clock, freshFor: 9e9 }));
routes.set('venues', { body: [{ name: 'Bryant-Denny' }] });
res = await call('venues');
check('a mismatched shared entry is ignored', res.body, JSON.stringify([{ name: 'Bryant-Denny' }]));

// A shared cache that throws costs nothing but itself.
const broken = {
  get: () => {
    throw new Error('down');
  },
  set: () => {
    throw new Error('down');
  },
};
reset({ sharedCache: broken });
res = await call('teams');
const second = await call('teams');
check('a broken shared cache still serves', res.statusCode, 200);
check('…and memory still caches', second.headers['x-proxy-cache'], 'HIT');

// The real @vercel/functions cache (its in-memory stand-in off Vercel),
// through the SHA-256 keys.
reset();
routes.set('player/returning?year=2026', { body: [{ team: 'Alabama' }] });
await call('player/returning', 'year=2026');
await settle();
reset();
calls.length = 0;
res = await call('player/returning', 'year=2026');
check('the real runtime cache round-trips an entry', res.headers['x-proxy-cache'], 'HIT');
check('…without calling CFBD', calls.length, 0);

if (failures > 0) {
  report(`\n✗ ${failures} of ${total} proxy-cache cases failed`);
  process.exit(1);
}
console.log(`✓ the CFBD proxy caches by freshness and falls back when CFBD fails (${total} cases)`);
