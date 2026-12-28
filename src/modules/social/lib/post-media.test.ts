import { describe, expect, it } from 'vitest';
import { readPostMedia, withPostFormat, mediaInput } from './post-media';

describe('readPostMedia', () => {
  it('reads stored images and videos and drops unsafe addresses', () => {
    expect(
      readPostMedia([
        { id: '1', url: '/api/social/media/files/a.jpg', type: 'image', alt: 'Ring' },
        { id: '2', url: 'https://cdn.test/a.mp4', type: 'video', format: 'reel' },
        { id: '3', url: 'javascript:alert(1)', type: 'image' },
        null,
      ])
    ).toEqual([
      { url: '/api/social/media/files/a.jpg', type: 'image', format: 'post', alt: 'Ring' },
      // One of two files, so it goes out as a slide and not as a reel.
      { url: 'https://cdn.test/a.mp4', type: 'video', format: 'post', alt: null },
    ]);
    expect(
      readPostMedia([{ url: 'https://cdn.test/a.mp4', type: 'video', format: 'reel' }])
    ).toMatchObject([{ format: 'reel' }]);
    expect(readPostMedia({})).toEqual([]);
  });
});

describe('withPostFormat', () => {
  const formats = (media: Parameters<typeof withPostFormat>[0]) =>
    withPostFormat(media).map((item) => item.format);

  it('keeps the chosen format of a single file', () => {
    expect(formats([{ type: 'image', format: 'story' }])).toEqual(['story']);
    expect(formats([{ type: 'video', format: 'reel' }])).toEqual(['reel']);
    expect(formats([{ type: 'image' }])).toEqual(['post']);
  });

  it('makes several files one carousel, and never a reel of a picture', () => {
    expect(
      formats([
        { type: 'video', format: 'reel' },
        { type: 'image', format: 'story' },
      ])
    ).toEqual(['post', 'post']);
    expect(formats([{ type: 'image', format: 'reel' }])).toEqual(['post']);
  });
});

describe('mediaInput', () => {
  it('sends the alt text of each picture as it is shown, also when there is none', () => {
    const file = (id: string, type: 'image' | 'video', alt: string | null) => ({ id, type, alt });
    expect(
      mediaInput([
        file('a', 'image', ' A vase '),
        file('b', 'image', null),
        file('v', 'video', 'x'),
      ])
    ).toEqual({
      mediaIds: ['a', 'b', 'v'],
      mediaFormats: { a: 'post', b: 'post', v: 'post' },
      mediaAlts: { a: 'A vase', b: '' },
    });
  });
});
