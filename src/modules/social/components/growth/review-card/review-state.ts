import type { ReviewSource } from '../../../config/review-card';
import type { ReviewEdit } from '../../../lib/review-text';
import type { PraiseItem } from '../../../types/review-card';
import type { ReviewDesign } from './look-step';

/**
 * What a person fills in on the Reviews tab. One customer's yes, name or stars must never end up at
 * another customer's words, so every change goes through the two functions at the end.
 */
export interface ReviewDraft extends ReviewEdit {
  way: 'paste' | 'inbox';
  /** What was pasted, unchanged. */
  pasted: string;
  /** The pasted words that the name, source and rating belong to. */
  about: string;
  picked: PraiseItem | null;
  /** As it is typed; only the first name is used. */
  name: string;
  /** Null until a person says where the customer wrote it. */
  source: ReviewSource | null;
  rating: number | null;
}

export interface ReviewState {
  draft: ReviewDraft;
  consent: boolean;
  consentNote: string;
  /** Null for the ready caption. */
  ownCaption: string | null;
  wanted: Partial<ReviewDesign>;
}

/** What is known about a review before a person says it: nothing. */
const NOTHING_KNOWN = {
  picked: null,
  name: '',
  source: null,
  rating: null,
  hidePersonal: false,
  shortenTo: null,
} as const satisfies Partial<ReviewDraft>;

export const newReview = (
  draft: Partial<ReviewDraft> = {},
  wanted: Partial<ReviewDesign> = {}
): ReviewState => ({
  draft: { way: 'paste', pasted: '', about: draft.pasted ?? '', ...NOTHING_KNOWN, ...draft },
  consent: false,
  consentNote: '',
  ownCaption: null,
  // It can be a photo of the customer.
  wanted: { ...wanted, photo: null },
});

/** The customer's own words, before anything is done to them. */
export const originalOf = ({ way, pasted, picked }: ReviewDraft) =>
  way === 'inbox' ? (picked?.text ?? '') : pasted;

/** The photo on the picture; only one layout shows it. */
export const photoIdOf = ({ layout, photo }: Partial<ReviewDesign>): string | null =>
  layout === 'photo' ? (photo?.id ?? null) : null;

/** Everything the customer says yes to. */
const agreedTo = ({ draft, wanted }: ReviewState) =>
  JSON.stringify([
    draft.way,
    draft.picked?.id,
    originalOf(draft),
    draft.hidePersonal,
    draft.shortenTo,
    draft.name,
    draft.source,
    photoIdOf(wanted),
  ]);

const withYesOf = (before: ReviewState, after: ReviewState): ReviewState => ({
  ...after,
  consent: before.consent && agreedTo(before) === agreedTo(after),
});

/** Characters that two texts share at their start and end. */
function sharedEnds(one: string, other: string): number {
  const shorter = Math.min(one.length, other.length);
  let start = 0;
  while (start < shorter && one[start] === other[start]) start += 1;
  let end = 0;
  while (end < shorter - start && one.at(-1 - end) === other.at(-1 - end)) end += 1;
  return start + end;
}

/** A text this short has only just been begun, so what is typed behind it belongs to it. */
const JUST_BEGUN = 20;

/**
 * Small corrections and more text behind it are still the same review. When more of it is gone, it
 * is taken for another customer's: typing a name twice is better than the wrong name.
 */
function isOtherText(about: string, pasted: string): boolean {
  if (!about.trim()) return false;
  const lost = about.length - sharedEnds(about, pasted);
  return !pasted.trim() || lost > Math.max(2, about.length * 0.2);
}

/** A change in step 1. */
export function changeReview(state: ReviewState, change: Partial<ReviewDraft>): ReviewState {
  const { draft } = state;
  const next: ReviewDraft = { ...draft, ...change };
  const isOther =
    next.way !== draft.way ||
    next.picked?.id !== draft.picked?.id ||
    (next.way === 'paste' && isOtherText(draft.about, next.pasted));
  if (isOther) {
    return newReview({ way: next.way, pasted: next.pasted, ...change }, state.wanted);
  }
  if (next.pasted === draft.pasted) {
    return withYesOf(state, { ...state, draft: { ...next, about: next.pasted } });
  }
  return withYesOf(state, {
    ...state,
    draft: {
      ...next,
      about:
        draft.about.length < Math.min(JUST_BEGUN, next.pasted.length) ? next.pasted : draft.about,
      // What was taken out or cut was decided for the text as it was.
      hidePersonal: false,
      shortenTo: null,
    },
  });
}

/** A change in step 3. */
export const changeDesign = (state: ReviewState, change: Partial<ReviewDesign>): ReviewState =>
  withYesOf(state, { ...state, wanted: { ...state.wanted, ...change } });
