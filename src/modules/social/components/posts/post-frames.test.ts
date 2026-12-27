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

describe('Instagram carousel', () => {
  const slide = (id: string, type: 'image' | 'video' = 'image') => ({
    id,
    url: `/${id}`,
    type,
    format: 'post' as const,
    alt: null,
  });
  const frame = (media: ReturnType<typeof slide>[]) =>
    renderToStaticMarkup(
      createElement(ChannelPostFrame, {
        channel: {
          name: 'Aroma Shop',
          username: null,
          picture: null,
          providerIdentifier: 'instagram',
          providerName: 'Instagram',
        },
        main: { key: 'main', content: '', media },
        comments: [],
        plain: true,
      })
    );

  it('puts every slide in a strip a finger can swipe, with arrows and dots', () => {
    const out = frame([slide('a.jpg'), slide('b.mp4', 'video'), slide('c.jpg')]);
    expect(out).toMatch(/snap-x[^"]*snap-mandatory/);
    expect(out.match(/aria-roledescription="slide"/g)).toHaveLength(3);
    for (const url of ['/a.jpg', '/b.mp4', '/c.jpg']) expect(out).toContain(`src="${url}"`);
    expect(out).toContain('aria-label="Next slide"');
    expect(out).toContain('aria-label="Go to slide 3"');
  });

  it('stays a plain picture with one file', () => {
    expect(frame([slide('a.jpg')])).not.toMatch(/snap-x|Next slide/);
  });
});
