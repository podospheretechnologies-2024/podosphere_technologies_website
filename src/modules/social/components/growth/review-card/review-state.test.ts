import { describe, expect, it } from 'vitest';
import type { PostMedia } from '../../../types/post';
import type { PraiseItem } from '../../../types/review-card';
import {
  changeDesign,
  changeReview,
  newReview,
  originalOf,
  type ReviewDraft,
  type ReviewState,
} from './review-state';

const A = 'The vase came well packed and stands in our hallway now.';
const B = 'Earrings are a bit heavy, but my sister likes them a lot.';
const message = (id: string, part: Partial<PraiseItem> = {}): PraiseItem => ({
  id,
  text: A,
  firstName: 'Priya',
  source: 'instagram',
  isPrivate: true,
  date: '2026-12-20T10:00:00Z',
  ...part,
});
const photo = { id: 'p1', url: '/p1.jpg' } as PostMedia;

/** A review with everything filled in and the yes ticked. */
const filled = (draft: Partial<ReviewDraft> = {}): ReviewState => ({
  ...changeReview(newReview({ pasted: A }), {
    name: 'Priya Sharma',
    source: 'google',
    rating: 5,
    ...draft,
  }),
  consent: true,
  consentNote: 'WhatsApp on 12 December',
  ownCaption: 'Thank you, Priya!',
  wanted: { layout: 'photo', look: 'dark', photo },
});
const nothingLeft = (state: ReviewState) => {
  expect(state).toMatchObject({ consent: false, consentNote: '', ownCaption: null });
  expect(state.wanted).toEqual({ layout: 'photo', look: 'dark', photo: null });
  expect(state.draft).toMatchObject({ rating: null, hidePersonal: false, shortenTo: null });
};
const type = (state: ReviewState, texts: string[]) =>
  texts.reduce((now, pasted) => changeReview(now, { pasted }), state);
const starts = (text: string) => Array.from(text, (_, index) => text.slice(0, index + 1));

describe('another review', () => {
  it('starts without a source, a rating or a yes', () => {
    expect(newReview().draft).toMatchObject({ name: '', source: null, rating: null });
    expect(newReview().consent).toBe(false);
  });

  it('takes nothing along when other words are pasted', () => {
    for (const texts of [[B], ['', B], [`${A} ${B}`, B], [`${B} ${A}`, B]]) {
      const after = type(filled(), texts);
      expect(originalOf(after.draft)).toBe(B);
      expect(after.draft).toMatchObject({ name: '', source: null });
      nothingLeft(after);
    }
  });

  it('takes nothing along when the old words are deleted and new ones typed', () => {
    const after = type(filled(), [...starts(A).reverse(), ...starts(B)]);
    expect(after.draft).toMatchObject({ pasted: B, name: '', source: null });
    nothingLeft(after);
    // Also when a few letters of a short one are left.
    const short = changeReview(newReview({ pasted: 'Nice vase' }), { name: 'Priya' });
    expect(type(short, ['Nice v', 'Nice p', 'Nice present']).draft.name).toBe('');
  });

  it('takes nothing along to or from the inbox, or to another message', () => {
    const inbox = changeReview(filled(), { way: 'inbox' });
    expect(inbox.draft).toMatchObject({ way: 'inbox', pasted: A, name: '', source: null });
    nothingLeft(inbox);
    const pick = (state: ReviewState, item: PraiseItem) =>
      changeReview(state, { picked: item, name: item.firstName, source: item.source });
    const first = {
      ...pick(inbox, message('m1')),
      consent: true,
      consentNote: 'by phone',
      ownCaption: 'Mine',
    };
    const rated = { ...changeReview(first, { rating: 4 }), consent: true };
    expect(rated.ownCaption).toBe('Mine');
    // The same words from somebody else.
    const second = pick(rated, message('m2', { firstName: 'Asha', source: 'facebook' }));
    expect(second.draft).toMatchObject({ name: 'Asha', source: 'facebook' });
    nothingLeft(second);
    const none = changeReview(rated, { picked: null });
    expect(none.draft).toMatchObject({ name: '', source: null });
    nothingLeft(none);
    const back = changeReview(rated, { way: 'paste' });
    expect(back.draft).toMatchObject({ pasted: A, name: '', source: null });
    nothingLeft(back);
  });
});

describe('the same review', () => {
  it('keeps the name and the rest after a small correction or more text, but not the yes', () => {
    for (const pasted of [A.replace('well', 'wel'), `${A} And my mother likes it.`, `So: ${A}`]) {
      const after = type(filled({ hidePersonal: true }), [pasted]);
      expect(after.draft).toMatchObject({ name: 'Priya Sharma', source: 'google', rating: 5 });
      expect(after).toMatchObject({ consent: false, ownCaption: 'Thank you, Priya!' });
      // What was hidden belonged to the text as it was.
      expect(after.draft.hidePersonal).toBe(false);
    }
  });

  it('keeps a name that was typed before the words', () => {
    const named = changeReview(newReview(), { name: 'Priya' });
    expect(type(named, starts(A)).draft).toMatchObject({ pasted: A, name: 'Priya' });
    expect(type(named, [A]).draft.name).toBe('Priya');
    expect(type(named, [...starts(A), B]).draft.name).toBe('');
  });

  it('needs a new yes after a change of words, name, source or photo', () => {
    const changes: Partial<ReviewDraft>[] = [
      { pasted: `${A}!` },
      { hidePersonal: true },
      { shortenTo: 160 },
      { name: 'Asha' },
      { source: 'facebook' },
    ];
    for (const change of changes) expect(changeReview(filled(), change).consent).toBe(false);
    for (const change of [
      { photo: null },
      { photo: { ...photo, id: 'p2' } },
      { layout: 'quote' as const },
    ]) {
      expect(changeDesign(filled(), change).consent).toBe(false);
    }
    const plain = { ...filled(), wanted: { layout: 'photo' as const, photo: null } };
    expect(changeDesign(plain, { photo }).consent).toBe(false);
    // And going back to how it was does not bring the yes back.
    expect(changeReview(changeReview(filled(), { name: 'A' }), { name: 'Priya Sharma' })).toEqual({
      ...filled(),
      consent: false,
    });
  });

  it('keeps the yes when only the look changes', () => {
    expect(changeDesign(filled(), { look: 'light', language: 'hindi' }).consent).toBe(true);
    expect(changeReview(filled(), { rating: 4 }).consent).toBe(true);
  });
});
