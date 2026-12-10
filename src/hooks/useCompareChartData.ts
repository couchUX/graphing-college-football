import { useMemo } from 'react';
import { isRushPlay } from '../utils/playType';
import { PlayData } from '../types';
import { TeamGame } from '../services/api';
import {
  getDisplayTeamColors,
  getDisplayTeamColorsForPlayerChart,
} from '../utils/displayTeamColors';
import { calculateSeasonMetrics, calculatePerGameMetrics } from '../utils/seasonMetrics';
import { createMultiTeamBarData } from '../utils/chartHelpers';
import { NCAA_AVERAGE_SR } from '../utils/chartConfig';
import { aggregateSeasonPlayerStats } from '../utils/seasonPlayerStats';
import {
  barTints,
  lineStyleProps,
  sideLabels,
  tintTeamColors,
  type LineStyle,
  type SideKey,
} from '../utils/compareSides';

// One side of a Team vs. Team comparison: the processed season for a single team.
export interface CompareSide {
  team: string;
  year: number;
  games: TeamGame[];
  allPlays: PlayData[];
  perGamePlays: Map<number, PlayData[]>;
  // The team's full (unfiltered) completed schedule. Per-game points are
  // placed by week from it, so a bye or a filtered-out game leaves a gap
  // instead of shifting later games up.
  schedule: TeamGame[];
}

/** A loaded side plus how the reader asked for it to be drawn. */
export interface CompareSideView {
  key: SideKey;
  side: CompareSide;
  colorId: string;
  lineStyle: LineStyle;
}

const isPassPlay = (p: PlayData) =>
  !!p.playType &&
  (p.playType.toLowerCase().includes('pass') ||
    p.playType.toLowerCase().includes('sack') ||
    p.playType.toLowerCase().includes('interception'));

// Per-game offensive splits for one team, ordered by that team's games.
const perGameSplits = (side: CompareSide) =>
  side.games.map((game) => {
    const teamPlays = (side.perGamePlays.get(game.id) || []).filter((p) => p.offense === side.team);
    const rush = teamPlays.filter(isRushPlay);
    const pass = teamPlays.filter(isPassPlay);
    const pct = (n: number, d: number): number | null => (d > 0 ? (n / d) * 100 : null);
    return {
      gameId: game.id,
      rushRate: pct(rush.length, teamPlays.length),
      rushSR: pct(rush.filter((p) => p.success).length, rush.length),
      passSR: pct(pass.filter((p) => p.success).length, pass.length),
    };
  });

/**
 * Builds the same chart-data shape as useSeasonChartData, but comparing two or
 * three specific team-seasons instead of a team vs. its average opponent. The
 * aggregate/per-game charts feed straight into TrendsChartsGrid; per-game line
 * charts use generic "Game N" labels since the sides don't share a schedule.
 *
 * How the sides stay apart when two are the same team: on line charts, each
 * side's own line style (solid/dashed/dotted); within a side, SR vs. XR and
 * rush vs. pass are told apart by shade and point shape (circle vs. triangle).
 * On bars, which can't be dashed, sides that share a color can fade (the
 * reader's choice, `fadeShared`): the newest season keeps the full color and
 * older ones are drawn lighter. With it off, every side draws in exactly the
 * color picked for it.
 */
export const useCompareChartData = (views: CompareSideView[], fadeShared = true) =>
  useMemo(() => {
    if (views.length < 2 || views.some((v) => !v.side.allPlays.length)) return null;

    const labels = sideLabels(views.map((v) => v.side));
    const tints = fadeShared
      ? barTints(views.map((v) => ({ team: v.side.team, year: v.side.year, colorId: v.colorId })))
      : views.map(() => 0);

    const sides = views.map((v, i) => {
      const { side } = v;
      const colors = getDisplayTeamColors(side.team, v.colorId);
      return {
        key: v.key,
        side,
        label: labels[i],
        // Lines keep the full team color; the line style does the separating.
        colors,
        barColors: tintTeamColors(colors, tints[i]),
        playerColors: tintTeamColors(getDisplayTeamColorsForPlayerChart(side.team, v.colorId), tints[i]),
        line: lineStyleProps(v.lineStyle),
        metrics: calculateSeasonMetrics(side.allPlays, side.team),
        perGame: calculatePerGameMetrics(side.perGamePlays, side.games, side.team),
        splits: perGameSplits(side),
        offensePlays: side.allPlays.filter((p) => p.offense === side.team),

      };
    });

    // ===== Bar charts (season aggregates) =====
    const overallPerformance = {
      labels: sides.map((s) => s.label),
      datasets: [
        {
          label: 'Explosiveness Rate (XR)',
          data: sides.map((s) => s.metrics.explosivenessRate),
          backgroundColor: sides.map((s) => s.barColors.explosive),
          stack: 'SRXR',
          datalabels: { display: false },
        },
        {
          label: 'Success Rate (SR)',
          data: sides.map((s) => s.metrics.successRate),
          backgroundColor: sides.map((s) => s.barColors.success),
          stack: 'SRXR',
          datalabels: {
            display: true,
            formatter: (_value: number, context: any) => sides[context.dataIndex]?.metrics.totalPlays,
          },
        },
        {
          type: 'line' as const,
          data: sides.map(() => NCAA_AVERAGE_SR),
          label: 'NCAA Avg SR',
          borderColor: '#757575',
          borderWidth: 2,
          borderDash: [3, 3],
          pointRadius: 0,
          datalabels: { display: false },
        },
        {
          type: 'line' as const,
          data: sides.map(() => null),
          label: '# Plays',
          backgroundColor: 'rgba(0, 0, 0, 0)',
          borderColor: 'rgba(0, 0, 0, 0)',
          borderWidth: 0,
          pointRadius: 0,
          datalabels: { display: false },
        },
      ],
    };

    const bar = (category: 'quarter' | 'down' | 'playType' | 'redZone' | 'distance') =>
      createMultiTeamBarData(
        category,
        sides.map((s) => ({ plays: s.offensePlays, label: s.label, colors: s.barColors })),
      );

    const performanceByDown = bar('down');
    const performanceByQuarter = bar('quarter');
    const performanceByPlayType = bar('playType');
    const performanceByFieldPosition = bar('redZone');
    const performanceByDistance = bar('distance');

    // ===== Line charts (per-game trends) =====
    // The x-axis is the calendar of the season, not a game count: one slot per
    // regular-season week (byes and filtered-out games stay empty, so every
    // side's week 5 sits over week 5), then the postseason games in date order.
    // Counting games instead lines sides up only when their byes happen to fall
    // in the same weeks.
    const isRegular = (g: TeamGame) => g.seasonType === 'regular';
    const regularWeeks = sides.flatMap((s) => s.side.schedule.filter(isRegular).map((g) => g.week));
    const firstWeek = regularWeeks.length ? Math.min(...regularWeeks) : 1;
    const lastWeek = regularWeeks.length ? Math.max(...regularWeeks) : 0;
    const weekCount = Math.max(0, lastWeek - firstWeek + 1);
    const postseasonOf = (side: CompareSide) =>
      side.schedule
        .filter((g) => !isRegular(g))
        .sort((x, y) => (x.startDate ?? '').localeCompare(y.startDate ?? ''));
    const postCount = Math.max(0, ...sides.map((s) => postseasonOf(s.side).length));
    const slotCount = weekCount + postCount;
    const gameLabels = [
      ...Array.from({ length: weekCount }, (_, i) => `Week ${firstWeek + i}`),
      ...Array.from({ length: postCount }, (_, i) => (postCount === 1 ? 'Postseason' : `Post ${i + 1}`)),
    ];
    // gameId -> slot, per side: a game two sides played against each other
    // shares one id, and in different seasons the same id can't recur anyway.
    const slotMaps = new Map(
      sides.map((s) => {
        const slots = new Map<number, number>();
        s.side.schedule.filter(isRegular).forEach((g) => slots.set(g.id, g.week - firstWeek));
        postseasonOf(s.side).forEach((g, i) => slots.set(g.id, weekCount + i));
        return [s.key, slots] as const;
      }),
    );

    // One game per side: a single point per series reads better as grouped
    // columns than as one-dot lines. Every side must have exactly one game so
    // the [0] accesses below are always safe.
    const singleGame = sides.every((s) => s.perGame.length === 1);
    const barCompare = (catLabels: string[], values: (s: (typeof sides)[number]) => (number | null)[]) => ({
      labels: catLabels,
      datasets: sides.map((s) => ({
        label: s.label,
        data: values(s),
        backgroundColor: s.barColors.success,
        datalabels: { display: false },
      })),
    });

    const slotted = (
      s: (typeof sides)[number],
      points: { gameId: number; value: number | null }[],
    ): (number | null)[] => {
      const arr: (number | null)[] = new Array(slotCount).fill(null);
      points.forEach(({ gameId, value }) => {
        const slot = slotMaps.get(s.key)?.get(gameId);
        if (slot != null && slot < slotCount) arr[slot] = value;
      });
      return arr;
    };
    const srSeries = (s: (typeof sides)[number], key: 'teamSR' | 'teamXR') =>
      slotted(s, s.perGame.map((g) => ({ gameId: g.gameId, value: g[key] * 100 })));
    const splitSeries = (s: (typeof sides)[number], key: 'rushRate' | 'rushSR' | 'passSR') =>
      slotted(s, s.splits.map((g) => ({ gameId: g.gameId, value: g[key] })));

    /** One side's line: its color, its dash, and a circle or a triangle. */
    const sideLine = (
      s: (typeof sides)[number],
      label: string,
      data: (number | null)[],
      color: string,
      shape: 'circle' | 'triangle',
      order: number,
    ) => ({
      label,
      data,
      borderColor: color,
      backgroundColor: 'transparent',
      borderWidth: 2.5,
      borderDash: s.line.borderDash,
      borderCapStyle: s.line.borderCapStyle,
      pointRadius: shape === 'triangle' ? 4.5 : 3.5,
      pointStyle: shape,
      pointBackgroundColor: color,
      spanGaps: false,
      tension: 0.15,
      datalabels: { display: false },
      order,
    });

    // Fresh instance per chart — Chart.js can attach internal state to dataset
    // objects, so the NCAA reference area must not be shared across charts.
    const ncaaArea = () => ({
      type: 'line' as const,
      label: 'NCAA Avg SR',
      data: Array(slotCount).fill(NCAA_AVERAGE_SR * 100),
      backgroundColor: 'rgba(0,0,0,0.03)',
      borderColor: 'transparent',
      pointRadius: 0,
      fill: 'origin' as const,
      tension: 0,
      datalabels: { display: false },
      order: 10,
    });

    const srxrByGame = singleGame
      ? barCompare(['Success rate', 'Explosiveness'], (s) => [s.perGame[0].teamSR * 100, s.perGame[0].teamXR * 100])
      : {
          labels: gameLabels,
          datasets: [
            ncaaArea(),
            ...sides.flatMap((s, i) => [
              sideLine(s, `${s.label} SR`, srSeries(s, 'teamSR'), s.colors.success, 'circle', i * 2 + 1),
              sideLine(s, `${s.label} XR`, srSeries(s, 'teamXR'), s.colors.explosive, 'triangle', i * 2 + 2),
            ]),
          ],
        };

    const rushRateByGame = singleGame
      ? barCompare(['Rush rate'], (s) => [s.splits[0].rushRate])
      : {
          labels: gameLabels,
          datasets: [
            {
              type: 'line' as const,
              label: '50% Line',
              data: Array(slotCount).fill(50),
              borderColor: 'rgba(0,0,0,0.15)',
              borderWidth: 1.5,
              pointRadius: 0,
              fill: false,
              tension: 0,
              datalabels: { display: false },
              order: 10,
            },
            ...sides.map((s, i) =>
              sideLine(s, `${s.label} Rush Rate`, splitSeries(s, 'rushRate'), s.colors.success, 'circle', i + 1),
            ),
          ],
        };

    // Labels end in "Rush SR" / "Pass SR": TrendsChartsGrid's play-type filter
    // keys on those suffixes.
    const rushPassByGame = singleGame
      ? barCompare(['Rush SR', 'Pass SR'], (s) => [s.splits[0].rushSR, s.splits[0].passSR])
      : {
          labels: gameLabels,
          datasets: [
            ncaaArea(),
            ...sides.flatMap((s, i) => [
              sideLine(s, `${s.label} Rush SR`, splitSeries(s, 'rushSR'), s.colors.success, 'circle', i * 2 + 1),
              sideLine(s, `${s.label} Pass SR`, splitSeries(s, 'passSR'), s.colors.explosive, 'triangle', i * 2 + 2),
            ]),
          ],
        };

    // ===== Player charts (every side, tagged for per-side filtering) =====
    // When the sides span seasons, each player carries a season tag ("'24")
    // for his axis label: the same quarterback can turn up once per year.
    const multiSeason = new Set(sides.map((s) => s.side.year)).size > 1;
    const stats = sides.map((s) => aggregateSeasonPlayerStats(s.side.allPlays, s.side.team));
    const tag = (players: any[], s: (typeof sides)[number]) =>
      players.map((p) => ({
        ...p,
        seasonTag: multiSeason ? `'${String(s.side.year).slice(-2)}` : null,
        side: s.key,
        team: s.side.team,
        teamColors: s.playerColors,
      }));

    const allRushers = sides.flatMap((s, i) => tag(stats[i].topRushers, s));
    const allPassers = sides.flatMap((s, i) => tag(stats[i].topPassers, s));
    const allReceivers = sides.flatMap((s, i) => tag(stats[i].topReceivers, s));

    return {
      sides: sides.map((s) => ({ key: s.key, label: s.label, team: s.side.team, year: s.side.year })),
      perGameChartType: (singleGame ? 'bar' : 'line') as 'bar' | 'line',
      overallPerformance,
      performanceByDown,
      performanceByQuarter,
      performanceByPlayType,
      performanceByFieldPosition,
      performanceByDistance,
      srxrByGame,
      rushRateByGame,
      rushPassByGame,
      allRushers,
      allPassers,
      allReceivers,
    };
  }, [views, fadeShared]);
