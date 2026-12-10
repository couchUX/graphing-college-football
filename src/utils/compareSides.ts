// Team vs. Team: up to three sides, each its own team, season, color, game
// selection and line style. Everything here is about telling the sides apart
// once two of them can be the same team (Alabama 2023 vs. Alabama 2024).

import { getDisplayTeamColors } from './displayTeamColors';
import { isCustomColorId } from './customColor';

export type SideKey = 'a' | 'b' | 'c';

/** Every slot, in order. A and B are always present; C is optional. */
export const SIDE_KEYS: readonly SideKey[] = ['a', 'b', 'c'];

export const MAX_SIDES = SIDE_KEYS.length;

export type LineStyle = 'solid' | 'dashed' | 'dotted';

export const LINE_STYLES: { value: LineStyle; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

export const isLineStyle = (value: unknown): value is LineStyle =>
  value === 'solid' || value === 'dashed' || value === 'dotted';

/**
 * Chart.js line props for a side's style. Dotted uses near-zero dashes with
 * round caps, which the canvas draws as dots at the line's own width.
 */
export const lineStyleProps = (style: LineStyle): { borderDash: number[]; borderCapStyle: 'butt' | 'round' } => {
  if (style === 'dashed') return { borderDash: [7, 4], borderCapStyle: 'butt' };
  if (style === 'dotted') return { borderDash: [0.5, 5], borderCapStyle: 'round' };
  return { borderDash: [], borderCapStyle: 'butt' };
};

/**
 * What a side is called on the charts: the school alone when every side plays
 * the same season (the familiar two-team case reads exactly as it always has),
 * otherwise the season in front, "2024 Alabama".
 */
export const sideLabels = (sides: { team: string; year: number }[]): string[] => {
  const oneSeason = sides.every((s) => s.year === sides[0]?.year);
  return sides.map((s) => (oneSeason ? s.team : `${s.year} ${s.team}`));
};

/**
 * The comparison's name: "Alabama vs. Georgia" plus the one season they share,
 * or "2024 Alabama vs. 2025 Alabama" and no shared season.
 */
export const compareTitle = (sides: { team: string; year: number }[]): { matchup: string; year: number | null } => {
  const oneSeason = sides.length > 0 && sides.every((s) => s.year === sides[0].year);
  return { matchup: sideLabels(sides).join(' vs. '), year: oneSeason ? sides[0].year : null };
};

// ===== Telling bars apart =====
//
// Canvas bars can't be dashed, so when two sides resolve to the same color
// (the same team in two seasons, or two teams that happen to share one), each
// later side's bars are mixed toward white. Sides with colors of their own are
// left exactly as they are.

const TINT_STEPS = [0, 0.45, 0.68];

const parseColor = (color: string): [number, number, number, number] | null => {
  const hex = color.trim().match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    const alpha = hex[2] ? parseInt(hex[2], 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
  }
  const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] != null ? Number(rgb[4]) : 1];
  return null;
};

/** `color` mixed toward white by `amount` (0–1), keeping its alpha. */
export const tintColor = (color: string, amount: number): string => {
  if (!amount) return color;
  const parsed = parseColor(color);
  if (!parsed) return color;
  const [r, g, b, a] = parsed;
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `rgba(${mix(r)}, ${mix(g)}, ${mix(b)}, ${Math.round(a * 1000) / 1000})`;
};

/**
 * How far to lighten each side's bars. Among sides that share a color, the
 * newest season keeps the full color and each older one steps lighter, so
 * 2024 → 2025 → 2026 Alabama reads pale to rich in chronological order,
 * whatever slots they sit in. Sides from the same season (two teams that
 * happen to share a color) step lighter left to right. A custom color is the
 * reader's own exact pick, so it is never faded and doesn't count toward
 * another side's fade.
 */
export const barTints = (sides: { team: string; year: number; colorId: string }[]): number[] => {
  const groups = new Map<string, number[]>();
  sides.forEach((s, i) => {
    if (isCustomColorId(s.colorId)) return;
    const key = sideColorKey(s.team, s.colorId);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const tints = sides.map(() => 0);
  groups.forEach((indices) => {
    [...indices]
      .sort((x, y) => sides[y].year - sides[x].year || x - y)
      .forEach((sideIndex, rank) => {
        tints[sideIndex] = TINT_STEPS[Math.min(rank, TINT_STEPS.length - 1)];
      });
  });
  return tints;
};

/** A team-colors object with every color lightened by `amount`. */
export const tintTeamColors = <T extends object>(colors: T, amount: number): T => {
  if (!amount) return colors;
  const out = { ...colors } as Record<string, unknown>;
  Object.entries(colors as Record<string, unknown>).forEach(([k, v]) => {
    if (typeof v === 'string') out[k] = tintColor(v, amount);
  });
  return out as unknown as T;
};

/**
 * The color a side's lines and bars are drawn in, normalized for comparing:
 * its RGB channels, so a palette's `rgba(…)` and a custom `#rrggbbaa` of the
 * same color match.
 */
export const sideColorKey = (team: string, colorId: string): string => {
  const color = getDisplayTeamColors(team, colorId).success;
  const parsed = parseColor(color);
  return parsed ? parsed.slice(0, 3).join(',') : color.replace(/\s+/g, '').toLowerCase();
};

/**
 * The line style a side should take once it's drawn in `colorKey`: its current
 * one, unless another side already draws that color in that style, in which
 * case the first style still free for that color. It lands in the side's own
 * dropdown, so it's a default the reader can see and change, not an override.
 */
export const distinctLineStyle = (
  current: LineStyle,
  colorKey: string,
  others: { colorKey: string | null; style: LineStyle }[],
): LineStyle => {
  const taken = new Set(others.filter((o) => o.colorKey === colorKey).map((o) => o.style));
  if (!taken.has(current)) return current;
  return LINE_STYLES.find((s) => !taken.has(s.value))?.value ?? current;
};
