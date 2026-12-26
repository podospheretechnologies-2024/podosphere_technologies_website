import { ApiError, apiFetch } from '@/shared/lib/fetcher';
import { BRAND_KIT_FIELDS, type BrandKit } from '../config/brand-kit';
import { segmentLine } from '../config/brand-research';
import type { AudienceSegment, BrandResearch, BrandSuggestion } from '../types/brand-research';

export const BRAND_RESEARCH_ROUTE = '/api/social/ai/brand-kit/research';

export async function researchBrand(input: { website: string; note?: string }): Promise<BrandResearch> {
  const answer = await apiFetch<BrandResearch | { error: string }>(BRAND_RESEARCH_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  // An error after a long wait comes with status 200, see keepAliveJson.
  if ('error' in answer) throw new ApiError(502, answer.error);
  return answer;
}

/** One field in the review: what is suggested, and whether the person takes it over. */
export interface ReviewRow extends BrandSuggestion {
  label: string;
  long: boolean;
  ticked: boolean;
}

/**
 * Ticked from the start only when it fills an empty field and needs no check, so a value somebody
 * wrote is never replaced without a click.
 */
export function buildReview(suggestions: BrandSuggestion[], kit: BrandKit): ReviewRow[] {
  return BRAND_KIT_FIELDS.flatMap(({ key, label, long }) => {
    const suggestion = suggestions.find((item) => item.field === key);
    if (!suggestion) return [];
    const ticked = Boolean(suggestion.value) && !kit[key].trim() && !suggestion.warning;
    return [{ ...suggestion, label, long, ticked }];
  });
}

/** The ticked values, for the form. An empty suggestion never clears a field. */
export function tickedValues(rows: ReviewRow[]): Partial<BrandKit> {
  return Object.fromEntries(
    rows.filter((row) => row.ticked && row.value.trim()).map((row) => [row.field, row.value.trim()])
  );
}

export function hasSegment(value: string, segment: AudienceSegment): boolean {
  return value.split('\n').includes(segmentLine(segment));
}

/** Adds the group's line, or takes it out. Lines a person changed stay as they are. */
export function toggleSegment(value: string, segment: AudienceSegment): string {
  const line = segmentLine(segment);
  const lines = value.split('\n').filter((item) => item.trim());
  return (lines.includes(line) ? lines.filter((item) => item !== line) : [...lines, line]).join('\n');
}
