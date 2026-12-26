import { describe, expect, it } from 'vitest';
import { readPostMedia } from './portal-post-media';

describe('readPostMedia', () => {
  it('reads stored images and videos and drops unsafe addresses', () => {
    expect(
      readPostMedia([
        { id: '1', url: '/api/social/media/files/a.jpg', type: 'image', alt: 'Ring' },
        { id: '2', url: 'https://cdn.test/a.mp4', type: 'video' },
        { id: '3', url: 'javascript:alert(1)', type: 'image' },
        null,
      ])
    ).toEqual([
      { url: '/api/social/media/files/a.jpg', type: 'image', alt: 'Ring' },
      { url: 'https://cdn.test/a.mp4', type: 'video', alt: null },
    ]);
    expect(readPostMedia({})).toEqual([]);
  });
});
