// Custom team colors: any color a reader picks, beside the curated palette.
//
// A color id is either a palette id ('crimson', 'dull-gold') or a custom color
// written as its six hex digits, lowercase and without the '#' ('1a6b3c'), so
// it reads cleanly in a URL (`teamColor=1a6b3c`, not `%231a6b3c`). No palette
// id is six hex digits, so the two never collide.

import { colorPalette, type ColorOption } from './colorPalette';

const CUSTOM_ID = /^[0-9a-f]{6}$/;

export const isCustomColorId = (id: string | null | undefined): id is string => !!id && CUSTOM_ID.test(id);

/** '#1A6B3C' → '1a6b3c', the id a custom color is stored and linked under. */
export const customColorId = (hex: string): string => hex.replace(/^#/, '').toLowerCase();

/** The '#rrggbb' a custom id stands for. */
export const customColorHex = (id: string): string => `#${id}`;

/**
 * What a reader typed, as a custom color id: '#1a6b3c', '1a6b3c', '#abc' or
 * 'rgb(26, 107, 60)'. Null when it isn't a color.
 */
export const parseColorInput = (text: string): string | null => {
  const t = text.trim().toLowerCase();
  const hex = t.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1];
    return h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  }
  const rgb = t.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$/);
  if (rgb) {
    const parts = rgb.slice(1, 4).map(Number);
    if (parts.some((n) => n > 255)) return null;
    return parts.map((n) => n.toString(16).padStart(2, '0')).join('');
  }
  return null;
};

const mix = (hex: string, target: number, amount: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const channel = (c: number) => Math.round(c + (target - c) * amount).toString(16).padStart(2, '0');
  return `#${channel((n >> 16) & 255)}${channel((n >> 8) & 255)}${channel(n & 255)}`;
};

/**
 * The palette entry for a color id, custom colors included: a custom color
 * gets a pale tint and a deep shade built from it the way the palette's are,
 * so it draws through every chart exactly like a curated one.
 */
export const resolveColorOption = (id: string | null | undefined): ColorOption | undefined => {
  if (!id) return undefined;
  if (isCustomColorId(id)) {
    const primary = customColorHex(id);
    return { id, primary, light: mix(primary, 255, 0.85), dark: mix(primary, 0, 0.35) };
  }
  return colorPalette.find((c) => c.id === id);
};
