import type { AudienceSegment } from '../types/brand-research';

export const BRAND_RESEARCH_NOTE_MAX_LENGTH = 1000;
/** Pages read besides the home page. */
export const BRAND_RESEARCH_EXTRA_PAGES = 6;

/** One audience group as one line of the brand kit, so it can be added and taken out again. */
export function segmentLine({ name, who, pain, message }: AudienceSegment): string {
  const parts = [who, pain && `Problem: ${pain}`, message && `Message: ${message}`].filter(Boolean);
  const sentences = parts.map((part) => (/[.!?]$/.test(part) ? part : `${part}.`)).join(' ');
  return `${name}: ${sentences}`;
}
