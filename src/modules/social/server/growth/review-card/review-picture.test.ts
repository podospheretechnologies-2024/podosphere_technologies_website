import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  CAPTION_LANGUAGES,
  PICTURE_FORMAT_INFO,
  PICTURE_FORMATS,
  PRODUCT_LOOKS,
} from '../../../config/product-post';
import { REVIEW_LAYOUTS, REVIEW_LIMITS, REVIEW_SOURCES } from '../../../config/review-card';
import { reviewerName, reviewSourceLine } from '../../../lib/review-caption';
import { cleanText } from '../../ai-team/slides/clean-text';
import { readPhoto } from '../product-post/product-photo';
import { renderReviewPicture, starsPart, type ReviewPictureInput } from './review-picture';

const brand = {
  brandName: 'Test Brand',
  logoDataUri: null,
  primary: '#17423B',
  accent: '#F2B84B',
  text: '#FFFFFF',
  mutedText: '#DDDDDD',
};
const input = (part: Partial<ReviewPictureInput> = {}): ReviewPictureInput => ({
  text: 'The vase arrived well packed and looks just like the photos.',
  firstName: 'Priya',
  source: 'google',
  rating: 5,
  language: 'english',
  photo: null,
  layout: 'quote',
  look: 'brand',
  format: 'feed',
  brand,
  ...part,
});
const HINDI =
  'मिट्टी का यह गुलदान बहुत सुंदर है। पैकिंग मज़बूत थी, सामान चार दिन में पहुँचा और माँ को भी ज़्यादा पसंद आया। ';
const photoOf = async (background: string) =>
  readPhoto(
    await sharp({ create: { width: 900, height: 1200, channels: 4, background } })
      .composite([
        {
          input: Buffer.from(
            '<svg width="300" height="500"><rect width="300" height="500" fill="#c33"/></svg>'
          ),
        },
      ])
      .png()
      .toBuffer()
  );

describe('renderReviewPicture', () => {
  it('fits the longest review, in English and Hindi, on every picture', async () => {
    const photos = [await photoOf('#00000000'), await photoOf('#8899aa'), null];
    // Words of ordinary length: 320 characters in all.
    const long = 'The colours are warmer than on the website and it stands in our hallway. '
      .repeat(5)
      .slice(0, REVIEW_LIMITS.words)
      .trim();
    const longHindi = HINDI.repeat(5).slice(0, REVIEW_LIMITS.words).trim();
    let turn = 0;
    for (const layout of REVIEW_LAYOUTS) {
      for (const look of PRODUCT_LOOKS) {
        for (const format of PICTURE_FORMATS) {
          for (const text of [long, longHindi]) {
            const photo = photos[(turn += 1) % photos.length];
            const { data, warnings } = await renderReviewPicture(
              input({ layout, look, format, photo, text })
            );
            expect(warnings).toEqual([]);
            const meta = await sharp(data).metadata();
            const { width, height } = PICTURE_FORMAT_INFO[format];
            expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', width, height]);
            expect([meta.exif, meta.icc, meta.xmp]).toEqual([undefined, undefined, undefined]);
          }
        }
      }
    }
  }, 120_000);

  it('has every letter of its own words, in every language', () => {
    for (const language of CAPTION_LANGUAGES) {
      expect(cleanText(reviewerName({ firstName: '', language })).missing).toEqual([]);
      for (const source of REVIEW_SOURCES) {
        const line = reviewSourceLine({ source, rating: 4, language });
        expect(cleanText(line).missing).toEqual([]);
      }
    }
    expect(cleanText(HINDI).missing).toEqual([]);
  });

  it('leaves smileys out with a warning, and nothing else', async () => {
    const { data, warnings } = await renderReviewPicture(
      input({ text: 'So soft 😍❤️, thank you!' })
    );
    expect(warnings.join()).toMatch(/cannot draw 😍 ❤️/);
    const same = await renderReviewPicture(input({ text: 'So soft, thank you!' }));
    expect(data.equals(same.data)).toBe(true);
  });

  it('refuses words that it could only show with letters missing', async () => {
    await expect(renderReviewPicture(input({ text: 'மிக அருமை' }))).rejects.toMatchObject({
      status: 422,
    });
    await expect(renderReviewPicture(input({ firstName: 'பிரியா' }))).rejects.toThrow(/this name/);
  });

  it('says when the name of a shop without a logo is cut', async () => {
    const long = { ...brand, brandName: 'Shree Ganesh Handicrafts and Marble Emporium, Jaipur' };
    for (const layout of REVIEW_LAYOUTS) {
      const { warnings } = await renderReviewPicture(input({ layout, brand: long }));
      expect(warnings).toEqual([expect.stringMatching(/name of the shop is too long/)]);
    }
  });

  it('uses the photo only in its own layout, and says when it is too small', async () => {
    const photo = await photoOf('#8899aa');
    const small = { ...photo, width: 200, height: 200 };
    const { warnings } = await renderReviewPicture(input({ layout: 'photo', photo: small }));
    expect(warnings.join()).toMatch(/small/);
    const [one, other] = await Promise.all(
      [photo, null].map((entry) => renderReviewPicture(input({ photo: entry })))
    );
    expect(one.data.equals(other.data)).toBe(true);
  });
});

describe('starsPart', () => {
  it('fills as many stars as the customer gave, of five', () => {
    for (const rating of [1, 2, 3, 4, 5]) {
      const svg = starsPart(rating, 50, '#000000', '#CCCCCC').draw(0, 0);
      expect(svg.match(/data-star="full"/g)).toHaveLength(rating);
      expect(svg.match(/data-star="empty"/g) ?? []).toHaveLength(5 - rating);
    }
  });

  it('draws none without a rating', () => {
    const none = starsPart(null, 50, '#000000', '#CCCCCC');
    expect([none.width, none.height, none.draw(0, 0)]).toEqual([0, 0, '']);
  });
});
