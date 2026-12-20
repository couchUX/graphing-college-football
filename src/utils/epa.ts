// EPA (Expected Points Added): how much a play changed the offense's expected
// points, from CFBD's per-play `ppa` field. Where SR asks "did the play stay
// on schedule?", EPA asks "how much did it help?", so a 60-yard touchdown and a
// lost fumble count for what they cost or gained rather than as one success or
// failure each.
//
// The Games page can show its team and player charts in either metric. EPA
// mode keeps every chart's shape and swaps SR (and XR, which EPA already
// rewards) for EPA per play. Rush rate, the Game Wave and win probability
// don't change.

import type { PlayData } from '../types';

export type ChartMetric = 'sr' | 'epa';

export const METRIC_PARAM = 'metric';

/**
 * Rough FBS offensive average, EPA per rush/pass play, garbage time excluded
 * (2019–2026). Charts draw it where they draw the 42% SR line.
 */
export const NCAA_AVERAGE_EPA = 0.13;

/** The metric a query string asks for: SR unless it says `metric=epa`. */
export const readMetric = (params: URLSearchParams): ChartMetric =>
  params.get(METRIC_PARAM) === 'epa' ? 'epa' : 'sr';

/** The param's value for a metric: null (leave it out) for the SR default. */
export const metricParamValue = (metric: ChartMetric): string | null => (metric === 'epa' ? 'epa' : null);

/** A play's EPA, or null where CFBD has none (two-point tries, a few odd rows). */
export const epaOf = (play: Pick<PlayData, 'ppa'>): number | null =>
  typeof play.ppa === 'number' && Number.isFinite(play.ppa) ? play.ppa : null;

/** EPA per play over the plays that have one; 0 when none do. */
export const epaPerPlay = (plays: Pick<PlayData, 'ppa'>[]): number => {
  let total = 0;
  let count = 0;
  plays.forEach(play => {
    const epa = epaOf(play);
    if (epa === null) return;
    total += epa;
    count += 1;
  });
  return count > 0 ? total / count : 0;
};

/** How many of the plays carry an EPA value. */
export const epaPlayCount = (plays: Pick<PlayData, 'ppa'>[]): number =>
  plays.filter(play => epaOf(play) !== null).length;

/** The embed's "Data definitions" line for EPA charts. */
export const EPA_DEFINITION =
  '<strong>EPA (Expected Points Added):</strong> How much a play changed the offense\u2019s expected points, ' +
  'from <a href="https://collegefootballdata.com" target="_blank" style="color: #525252; text-decoration: underline;">CollegeFootballData.com</a>. ' +
  'Charts show EPA per play; the dashed line marks a rough FBS average of 0.13.';

/** The parts of a Chart.js tooltip or datalabels context the EPA callbacks read. */
export interface EpaChartContext {
  dataIndex: number;
  parsed: { x: number; y: number };
  raw?: { dd?: string; text?: string } | null;
  dataset: { label?: string; yAxisID?: string; epaPlays?: number[] };
}

/** A side's chart colors, as the EPA builders use them. */
export interface EpaSideColors {
  success: string;
  explosive: string;
}

/** A player row on an EPA player chart. */
export interface EpaPlayerRow {
  name: string;
  epaTotal?: number;
  epaPlays?: number;
  teamColors: EpaSideColors;
}
