import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MediaFormat } from '../../config/media';
import { ChannelPostFrame } from './post-frames';

const html = (provider: string, format: MediaFormat, plain: boolean) =>
  renderToStaticMarkup(
    createElement(ChannelPostFrame, {
      channel: {
        name: 'Aroma Shop',
        username: null,
        picture: null,
        providerIdentifier: provider,
        providerName: provider,
      },
      main: {
        key: 'main',
        content: 'Our winter sale starts today',
        media: [{ id: 'm', url: '/a.jpg', type: 'image', format, alt: null }],
      },
      comments: [{ key: 'c', content: 'Link in bio', media: [] }],
      plain,
    })
  );

/** Example numbers, times and buttons the frames use in the composer. */
const MADE_UP =
  /followers|>88<|88\s*<|comments?\b(?!s)|reposts|Be the first|>Follow<|Founder|Just now|30m|>now<|Original audio|aromashop|podosphere/;

describe('ChannelPostFrame for clients', () => {
  const formats: MediaFormat[] = ['post', 'reel', 'story'];
  it.each(
    ['instagram', 'facebook', 'linkedin', 'pinterest'].flatMap((p) =>
      formats.map((f) => [p, f] as const)
    )
  )('shows nothing made up on %s (%s)', (provider, format) => {
    const out = html(provider, format, true);
    expect(out).not.toMatch(MADE_UP);
    expect(out).toContain('Aroma Shop');
  });

  it('keeps the example numbers in the composer', () => {
    expect(html('linkedin', 'post', false)).toContain('2,871 followers');
    expect(html('instagram', 'post', false)).toContain('Be the first to like this');
  });
});

describe('a carousel whose first file is a reel in the library', () => {
  it.each([
    ['instagram', /1\/3/],
    ['facebook', /a\.mp4[^]*b\.jpg[^]*c\.jpg/],
    ['linkedin', /a\.mp4[^]*b\.jpg[^]*c\.jpg/],
  ])('shows all slides on %s', (provider, expected) => {
    const out = renderToStaticMarkup(
      createElement(ChannelPostFrame, {
        channel: {
          name: 'Aroma Shop',
          username: null,
          picture: null,
          providerIdentifier: provider,
          providerName: provider,
        },
        main: {
          key: 'main',
          content: 'Three looks',
          media: [
            { id: 'a', url: '/a.mp4', type: 'video', format: 'reel', alt: null },
            { id: 'b', url: '/b.jpg', type: 'image', format: 'post', alt: null },
            { id: 'c', url: '/c.jpg', type: 'image', format: 'post', alt: null },
          ],
        },
        comments: [],
        plain: true,
      })
    );
    expect(out).toMatch(expected);
  });
});
