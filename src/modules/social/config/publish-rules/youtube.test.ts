import { describe, expect, it } from 'vitest';
import type { YouTubeOptions } from '../channel-options';
import { publishProblem, type PublishRuleItem } from '../publish-rules';

const video = { type: 'video', mimeType: 'video/mp4' } as const;
const image = { type: 'image', mimeType: 'image/webp' } as const;
const check = (youtube: YouTubeOptions = {}, extra: Partial<PublishRuleItem> = {}) =>
  publishProblem('youtube', { content: 'a < b', media: [video], options: { youtube }, ...extra });

describe('YouTube rules', () => {
  it('wants exactly one video; pictures for other channels are fine', () => {
    expect(check({}, { media: [image] })).toMatch(/need a video/);
    expect(check({}, { media: [video, video] })).toMatch(/only one video/);
    expect(check({}, { media: [image, video] })).toBeNull();
  });

  it('checks title and tags', () => {
    expect(check({ title: 'a'.repeat(100), tags: ['a'.repeat(249), 'b'.repeat(250)] })).toBeNull();
    expect(check({ title: 'a'.repeat(101) })).toMatch(/at most 100/);
    expect(check({ title: 'a > b' })).toMatch(/cannot have < or >/);
    expect(check({ tags: ['<b>'] })).toMatch(/cannot have < or >/);
    // The quotes around a tag with a space count.
    expect(check({ tags: ['a'.repeat(249), `b ${'c'.repeat(248)}`] })).toMatch(/at most 500/);
  });

  it('checks the thumbnail when its type or size is known', () => {
    const thumbnail = (mimeType: string | null, fileSize?: number) =>
      check({}, { thumbnail: { mimeType, fileSize } });
    expect(thumbnail('image/webp')).toMatch(/JPG or PNG/);
    expect(thumbnail('image/png')).toBeNull();
    expect(thumbnail(null)).toBeNull();
    expect(thumbnail('image/png', 51 * 1024 * 1024)).toMatch(/50 MB/);
  });
});
