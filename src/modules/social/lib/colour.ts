const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function parseHexColour(value: string | null | undefined, fallback: string): string {
  const raw = value?.trim() ?? '';
  if (!HEX.test(raw)) return fallback;
  if (raw.length === 4) {
    const [, r, g, b] = raw;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return raw.toUpperCase();
}

/** Relative luminance (0–1) for contrast picks. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastText(bg: string, light = '#FFFFFF', dark = '#0F172A'): string {
  return luminance(bg) > 0.45 ? dark : light;
}

export const WHITE = '#FFFFFF';
export const NEAR_BLACK = '#0B0B12';
/** WCAG AA for running text. */
export const TEXT_CONTRAST = 4.5;

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

export function mix(from: string, to: string, share: number): string {
  const target = channels(to);
  return `#${channels(from)
    .map((value, index) => Math.round(value + (target[index]! - value) * share))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

/** White when it is readable, else near black, else black (a middle grey needs it). */
export function readableOn(background: string): string {
  if (contrast(WHITE, background) >= TEXT_CONTRAST) return WHITE;
  return contrast(NEAR_BLACK, background) >= TEXT_CONTRAST ? NEAR_BLACK : '#000000';
}
