import { describe, expect, it } from 'vitest';
import type { PortalPostChannel, PortalPostMedia } from '../types/portal-content';
import { filesText, slideCount } from './portal-content.client';

const file = (url: string, type: 'image' | 'video' = 'image'): PortalPostMedia => ({
  url,
  type,
  format: 'post',
  alt: null,
});
const channel = (
  media: PortalPostMedia[],
  comments: PortalPostChannel['comments'] = []
): PortalPostChannel => ({
  name: 'Aroma',
  username: null,
  provider: 'instagram',
  picture: null,
  text: '',
  media,
  comments,
});

describe('what a post holds, before the client approves it in a list', () => {
  const three = [file('a'), file('b'), file('c')];
  it.each([
    ['Text only', [channel([])]],
    ['1 picture', [channel([file('a')])]],
    ['1 video', [channel([file('v', 'video')])]],
    ['3 slides', [channel(three), channel(three)]],
    ['3 slides, 1 is a video', [channel([file('a'), file('b'), file('v', 'video')])]],
    ['2 slides, all videos', [channel([file('v', 'video'), file('w', 'video')])]],
    ['1 video, as a reel', [channel([{ ...file('v', 'video'), format: 'reel' }])]],
    ['1 picture, as a story', [channel([{ ...file('a'), format: 'story' }])]],
    // Another carousel on the second channel, and a file in a follow-up post.
    ['3 pictures and 1 video', [channel(three), channel([file('v', 'video')])]],
    ['4 pictures', [channel(three, [{ text: '', media: [file('d')] }])]],
  ])('%s', (text, channels) => {
    expect(filesText({ channels })).toBe(text);
  });

  it('counts slides only on a carousel', () => {
    expect(slideCount({ channels: [channel([file('a')])] })).toBe(0);
    expect(slideCount({ channels: [channel([file('a')]), channel(three)] })).toBe(3);
  });
});
