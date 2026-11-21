# Project guide — graphingcollegefootball.com

Advanced college football analytics: play-by-play charts, season trends, SP+
ratings, and auto-surfaced storylines. React + TypeScript + Vite + Tailwind,
Chart.js for every visualization, deployed on Vercel.

> Pending work lives in [`TODO.md`](./TODO.md). Design and review plans live in
> [`docs/plan/`](./docs/plan/).

## The one rule that matters

**The visualizations are the product.** Chart datasets, options, colors,
datalabels, legends, reference lines and heights are deliberately designed —
do not restyle them as a side effect of other work. Specifically off-limits
without an explicit ask:

- `src/utils/teamColors.ts`, `colorPalette.ts`, `displayTeamColors.ts` (values)
- `src/utils/chartConfig.ts` defaults, `chartOptions.ts`, `chartHelpers.ts`
- `src/constants/chartDimensions.ts`
- Charts always render on a white canvas.

The site is **light-only by design**. Dark chrome behind a white chart canvas
is too high contrast — there is no dark theme and no `prefers-color-scheme`
variant. Don't add one.

## Structure

```
src/
  main.tsx             mounts the app; restores each section's remembered query string first
  App.tsx              pathname router; each page is React.lazy'd into its own chunk
  components/
    AppShell.tsx       masthead, nav, footer, About/Contact modals — every page wraps in this
    ChartCard.tsx      the white plate a chart sits on (title, share menu, one responsive canvas)
    ShareMenu.tsx      per-card share button: copy embed, copy/download image, copy link
    MetricCard.tsx     ruled stat columns + MetricRow
    SubTabs.tsx        within-page view switcher (Trends, Discover)
    Dashboard.tsx      /games
    RatingsPage.tsx    /ratings
    TeamTrendsPage.tsx /trends  (season trends, Team vs. Team, multi-year SP+)
    DiscoverPage.tsx   /discover
    ChartsGrid.tsx     the Games chart grid
    TrendsChartsGrid.tsx  the season-trends chart grid
  hooks/               useChartData, useSeasonChartData, useCompareChartData, useBoxScore, useToast
  services/            api.ts (CFBD via the /api/cfbd proxy), boxScoreApi, ratingsApi, seasonApi
  detectors/           Discover storyline detectors + registry
  utils/               chart helpers, metrics, embed generators, accent, playType, analytics
                       urlState (query-string state), sessionViewState (see below),
                       shareImage + shareLink (see Sharing), garbageTime (see below)
```

### Design system

Tokens live in `tailwind.config.js` and `src/index.css`. The Tailwind `neutral`
scale is **remapped to a warm paper/ink palette**, so `neutral-*` utilities
across the app carry the design; radii collapse toward 4px and card-weight
shadows are neutralized (structure comes from hairlines).

- `bg-paper` ground, `bg-surface` (white) for plates, `text-ink`, `text-byline`
- `.plate` — bordered white card; `.btn-ink` — primary action (disabled becomes
  an outlined ghost, never a gray fill); `.chart-box` — responsive chart height
- `--accent` is the **selected team's color** at runtime (`src/utils/accent.ts`,
  with a luminance clamp so pale golds stay legible); crimson is the default.
- Type is Inter Tight, self-hosted via `@fontsource-variable/inter-tight`.
  Sentence case everywhere — no all-caps or letterspaced labels.

### Page state

Every page keeps its view state in the query string (`src/utils/urlState.ts`),
which doubles as the shareable link. But `MainNav` is plain `<a href="/trends">`
— there's no client-side router — so each section switch is a full page load
and that query string would die with it.

`src/utils/sessionViewState.ts` bridges the gap: it snapshots the whole query
string per path into sessionStorage on `pagehide`, and `main.tsx` replays it
before React mounts, so each page's existing URL-restore path does the rest.
**A URL that carries any params of its own is left alone**, so a shared link
never inherits the visitor's last session. sessionStorage, not localStorage:
the memory lasts the browsing session and each tab keeps its own, so two tabs
on different seasons don't fight and tomorrow's visit starts clean. A tab
opened from another one does start with a copy of its opener's snapshots —
that's how the browser duplicates sessionStorage — after which the two
diverge.

### Embeds

`src/utils/chartEmbedGenerator.ts` is the generic engine: hand it the exact
data + options a chart renders with and it emits self-contained HTML. Callbacks
that close over local data are "baked" at copy time, so **any function stored on
chart data/options must be closure-free** (arguments and globals only) or it
won't survive serialization. `trendsEmbedGenerator.ts` and `boxScoreEmbed.ts`
are older bespoke templates still used by the season-trends and box-score paths.

The Game Wave embed is its own thing (`gameWaveEmbed.ts`): no Chart.js, no
canvas. It ships the game's events plus **`createWaveRuntime`'s own source**
(`Function.prototype.toString`) so the copied chart re-bins itself to its
container using the same code the page runs — dot tooltips included
(`bindTooltip`), so the copy hovers the way the page does. That closure must stay
self-contained — no imports, no module constants, no syntax the build might
turn into a helper call (spread, async) — or the copy throws. The rule is
spelled out at the top of `gameWaveRuntime.ts`, and `npm run check:embed`
enforces it: `tsc` and `vite build` both pass happily when it's broken.

**Never load Chart.js from a static `<script src>` tag in an embed.** Both
generators inject it from inline JS via `embedChartLoader.ts`, sequentially,
because WordPress performance plugins rewrite script tags — adding `async`, or
parking the URL on a `data-*` attribute. The datalabels UMD bundle reads
`window.Chart` the moment it executes, so any reordering leaves it undefined
and every chart on the page dies with "Chart library failed to load." Embeds
still render in Gutenberg's sandboxed block preview when this is broken, so it
only shows up once published.

### Sharing

Every chart card (and box score, top-25 table, Discover card) has one share
button. The card's root carries an `id` (the deep-link fragment, e.g.
`/games?…#win-probability`) and `data-share-card`; `ShareMenu` finds its card by
walking up to that attribute, so a new card needs those two attributes and a
`<ShareMenu>` in its header — nothing else.

- **Images** (`shareImage.ts`) rasterize the live card with `modern-screenshot`
  (lazy-loaded), onto paper with a 32px margin, at up to 3×. Chart.js canvases
  are re-rendered at that density for the capture and put back after. Form
  controls and anything marked `data-share-exclude` stay out of the image.
- **Links** (`shareLink.ts`): `AppShell` watches for the linked card to render,
  scrolls to it, holds it in place while sections above it load, and flashes
  an accent outline. Any scroll or keypress from the reader cancels that.
  Code that rewrites the URL with `replaceState` must keep `location.hash`.
- A link must reopen the chart as shown. Pickers write a pending choice into
  the URL before anything reloads, so a page's fetch snapshots the params it
  loads (`snapshotParams`) and pins them on success (`pinLoadedParams`); links
  take those keys from the pin. Any setting that changes what a chart shows
  (a filter, Totals vs. Averages, a hidden series) has to live in the URL too,
  or its link can't reproduce it. A card-only setting goes in `linkParams`.

### Garbage time

`src/utils/garbageTime.ts` tags every play snapped with the game out of reach:
a margin **strictly greater** than 38/28/22/16 points in Q1–Q4 (the SP+
definition), never in overtime, not sticky. The margin is read from a running
score **going into** the play — CFBD stamps the score *after* it, so a
touchdown's own row already holds the six — which means tagging has to see the
whole raw feed, kickoffs and extra points included. `processPlayData` does it
first, before it filters down to rush/pass, and every `PlayData` carries
`garbageTime` plus the score at the snap. Tags are keyed on the play objects,
not ids.

CFBD's stamps glitch in both directions (kickoff rows carrying a touchdown
that never happened, a scoring row sorted a play out of place), so a team's
score after a row is the **median of three consecutive stamps**, not a running
max: max() locks in every overstatement. Don't "simplify" it back; the check
script has the two real games that broke it.

It is deliberately **not** hindsight-based. A comeback makes later plays count
again, but never re-labels the stretch before it; see the decision in
TODO.md's Shipped notes before changing that.

Whether a tag counts is a page setting (`useGarbageTimeSetting`, URL param
`garbageTime`, written only as `include` since excluding is the default).
With it on, anything that adds plays up uses `countedPlays`; charts that place
plays along the game (Game Wave, play maps, cumulative lines) keep every play
on its x position and draw garbage time gray, with running totals held level
through it (`withGarbageTimeHeld`). With it off, every dataset is exactly what
it was before the feature. The box score and win probability come from CFBD
and ignore the setting. The CSV always exports every play, with a
`garbage_time` column.

The cumulative lines' gray comes from a Chart.js `segment` callback stored on
the dataset, so it follows the embed rule above: closure-free, color written
out. `npm run check:garbage` covers the margin rules; with a `CFB_API_KEY` (or
`CFBD_BASE` pointed at a proxy) it also replays a seven-game Alabama reference
table, where close games must exclude nothing.

### The CFBD proxy and its quota

Every CFBD call counts against the key's monthly quota, and when it
runs out CFBD answers 429 to everything and the whole site goes blank. That
happened in Nov 2026: Season Trends alone costs ~5 calls per game, ~60 per
team-season, and the proxy used to keep each answer for only 5 minutes.

`api/cfbd.js` now keeps each answer for as long as its data can still change:

| What | Fresh for |
| --- | --- |
| A past season (`year` before the current one; January counts as last season) | 7 days |
| Team list, talent, returning production | 1 day |
| One game (`gameId`, `games?id=`, or a team's `week`) that isn't final | 5 min |
| …final less than a day after kickoff | 30 min |
| …final a day or more | 7 days |
| Everything else this season (schedules, SP+, PPA, season stats) | 30 min |
| Any empty answer | at most 1 day |

A game's state comes from its `/games?id=` row, fetched through the same
cache, and the page asks for that row anyway, so the lookup is free in
practice. Answers live in three layers: the CDN (`s-maxage` is set to whatever
freshness is left), Vercel's Runtime Cache (`@vercel/functions`, shared across
instances, survives deploys, keyed by SHA-256 because the package's default
32-bit hash would collide), and instance memory. Copies are kept 30 days, and
**when CFBD fails, the last good copy is served** (`X-Proxy-Cache: STALE`)
in place of the error. `X-Proxy-Fresh-For` on every response shows the rule
that applied. To drop everything: `vercel cache purge`, or bump
`CACHE_NAMESPACE`. `npm run check:cache` covers the rules and the fallback.
The local Vite proxy doesn't cache at all, so dev hits CFBD directly.

When the team list still fails to load (no copy anywhere and CFBD down), each
team picker says so and offers a retry (`TeamListError`) rather than answering
"No teams found".

## Commands

```bash
npm run dev      # vite dev server (proxies /api/cfbd with CFB_API_KEY from .env)
npm run build    # production build
npm run lint     # eslint
npx tsc --noEmit -p tsconfig.app.json   # typecheck (build does not typecheck)
npm run check:embed   # prove the Game Wave embed's serialized runtime stands alone
npm run check:filters # exercise the all-plays column-filter grammar
npm run check:garbage # garbage-time margin rules (+ live reference table with a key)
npm run check:postseason # label a postseason game from CFBD's free-text notes
npm run check:wp <gameId>   # is a win probability row a before-play or after-play snapshot?
npm run check:cache   # the CFBD proxy's freshness rules and its fallback when CFBD fails
```

A `CFB_API_KEY` in `.env` is required for live data; it stays server-side via
the `/api/cfbd` proxy (`api/cfbd.js` in production, the Vite proxy locally).

## Git workflow

**Do NOT push to `main` without explicit approval.** Commit locally, then ask
before pushing or deploying — the user reviews changes before they go live.

## Code review

**Greptile is the only code reviewer.** Trigger it with a `@greptile review`
comment on the PR and iterate to a 5/5 score. **CodeRabbit is disabled** — don't
trigger it or wait on its reviews.
