import { describe, expect, it } from 'vitest';
import { CAPTION_LANGUAGES } from '../config/product-post';
import { REVIEW_SOURCES } from '../config/review-card';
import { reviewAlt, reviewCaption, reviewSourceLine } from './review-caption';

describe('review words', () => {
  it('names the source, and the rating only when there is one', () => {
    expect(reviewSourceLine({ source: 'google', rating: 4, language: 'english' })).toBe(
      'Google review, 4 of 5'
    );
    expect(reviewSourceLine({ source: 'google', rating: 4, language: 'hindi' })).toBe(
      'Google रिव्यू, 5 में से 4'
    );
    for (const source of REVIEW_SOURCES) {
      for (const language of CAPTION_LANGUAGES) {
        expect(reviewSourceLine({ source, rating: null, language })).not.toMatch(/\d/);
      }
    }
  });

  it('thanks without praise, with and without a name', () => {
    for (const language of CAPTION_LANGUAGES) {
      expect(reviewCaption({ firstName: 'Priya', language })).toContain('Priya');
      const without = reviewCaption({ firstName: '', language });
      expect(without).not.toMatch(/undefined|, [.।]|\s[.।,]/);
      expect(without).not.toMatch(/best|love|amazing|happy|5 star|gift|discount/i);
    }
  });

  it('describes the picture with the words themselves', () => {
    expect(
      reviewAlt('So soft', { firstName: '', source: 'other', rating: 5, language: 'english' })
    ).toBe('“So soft” A customer. Customer review, 5 of 5.');
  });
});
