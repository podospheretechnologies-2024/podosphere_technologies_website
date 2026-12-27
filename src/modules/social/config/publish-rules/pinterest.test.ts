import { describe, expect, it } from 'vitest';
import type { PinterestOptions } from '../channel-options';
import { threadPublishProblem } from '../publish-rules';
import { pinterestProblem } from './pinterest';

const files = (images: number, videos = 0) => [
  ...Array.from({ length: videos }, () => ({ type: 'video' as const })),
  ...Array.from({ length: images }, () => ({ type: 'image' as const })),
];

describe('pinterestProblem', () => {
  it.each([
    [1, 0],
    [2, 0],
    [5, 0],
    [0, 1],
    [1, 1],
  ])('takes %i images and %i videos', (images, videos) => {
    expect(pinterestProblem({ content: '', media: files(images, videos) })).toBeNull();
  });

  it.each([
    [0, 0, /need an image or a video/],
    [6, 0, /up to 5 images/],
    [0, 2, /one video/],
    [2, 1, /one image next to it/],
  ])('refuses %i images and %i videos', (images, videos, message) => {
    expect(pinterestProblem({ content: '', media: files(images, videos) })).toMatch(message);
  });

  it.each<[PinterestOptions, RegExp]>([
    [{ title: 'x'.repeat(101) }, /title can be at most 100/],
    [{ altText: 'x'.repeat(501) }, /alt text can be at most 500/],
    [{ link: `https://a.in/${'x'.repeat(2048)}` }, /link is too long/],
    [{ link: 'a.in' }, /must start with http/],
    [{ boardId: 'x'.repeat(65) }, /./],
  ])('checks the options %#', (pinterest, message) => {
    const item = { content: '', media: files(1), options: { pinterest } };
    expect(threadPublishProblem('pinterest', [item])).toMatch(message);
  });
});
