import { describe, expect, it } from 'vitest';
import { linkedinDocumentTitle, linkedinProblem } from './linkedin';
import type { PublishRuleMedia } from './types';

const image: PublishRuleMedia = { type: 'image', mimeType: 'image/png' };
const video: PublishRuleMedia = { type: 'video', mimeType: 'video/mp4' };
const images = (count: number) => Array.from({ length: count }, () => image);
const document = (documentTitle?: string) => ({ linkedin: { asDocument: true, documentTitle } });

describe('linkedinProblem', () => {
  it('keeps the limits of LinkedIn', () => {
    expect(linkedinProblem({ content: 'x'.repeat(3000), media: images(20) })).toBeNull();
    expect(linkedinProblem({ content: 'x'.repeat(3001), media: [] })).toMatch(/3,000 characters/);
    expect(linkedinProblem({ content: '', media: images(21) })).toMatch(/up to 20 images/);
    expect(linkedinProblem({ content: '', media: [video, image] })).toMatch(/one video/);
  });

  it('takes every image type that can be converted, also when the type is not known', () => {
    for (const mimeType of ['image/webp', 'image/avif', 'application/octet-stream', undefined]) {
      expect(linkedinProblem({ content: 'Hi', media: [{ ...image, mimeType }] })).toBeNull();
    }
    const bmp = { ...image, mimeType: 'image/bmp' };
    expect(linkedinProblem({ content: 'Hi', media: [bmp] })).toMatch(/Use a JPEG or PNG/);
    const media = [bmp, bmp];
    expect(linkedinProblem({ content: 'Hi', media, options: document() })).toMatch(/BMP/);
  });

  it('says what a document needs', () => {
    const check = (content: string, media: PublishRuleMedia[], title?: string) =>
      linkedinProblem({ content, media, options: document(title) });
    expect(check('Hi', images(2))).toBeNull();
    expect(check('', images(20), 'Lookbook')).toBeNull();
    expect(check('Hi', images(1))).toMatch(/2 to 20 images/);
    expect(check('Hi', [video])).toMatch(/2 to 20 images/);
    expect(check(' ', images(2))).toMatch(/title/);
  });
});

describe('linkedinDocumentTitle', () => {
  it('is what was typed, else the first line, never longer than LinkedIn shows', () => {
    const content = '\n Winter lamps \nNow in store';
    expect(linkedinDocumentTitle({ content, options: document(' Lookbook ') })).toBe('Lookbook');
    expect(linkedinDocumentTitle({ content })).toBe('Winter lamps');
    expect([...linkedinDocumentTitle({ content: '🪔'.repeat(150) })]).toHaveLength(100);
  });
});
