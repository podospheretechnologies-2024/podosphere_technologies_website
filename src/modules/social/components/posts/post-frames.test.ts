import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MediaFormat } from '../../config/media';
import { PostChangesPanel } from './post-changes-panel';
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
    ['instagram', 'facebook', 'linkedin', 'linkedin-page', 'pinterest'].flatMap((p) =>
      formats.map((f) => [p, f] as const)
    )
  )('shows nothing made up on %s (%s)', (provider, format) => {
    const out = html(provider, format, true);
    expect(out).not.toMatch(MADE_UP);
    expect(out).toContain('Aroma Shop');
  });

  it('keeps the example numbers in the composer', () => {
    expect(html('linkedin', 'post', false)).toContain('2,871 followers');
    expect(html('linkedin-page', 'post', false)).toContain('2,871 followers');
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

describe('what changed', () => {
  it('marks the slide the client asked about in the version they had, not in the new one', () => {
    const file = (url: string, mark?: 'moved') => ({
      url,
      type: 'image' as const,
      format: 'post' as const,
      alt: null,
      ...(mark ? { mark } : {}),
    });
    const out = renderToStaticMarkup(
      createElement(PostChangesPanel, {
        viewer: 'client',
        formatDate: String,
        changes: {
          asked: { text: 'Put it last', at: '2027-01-01T00:00:00Z', slide: 1 },
          added: [],
          removed: [],
          channels: [
            {
              channels: 'YouTube',
              media: {
                before: [file('/a.jpg'), file('/b.jpg')],
                now: [file('/b.jpg', 'moved'), file('/a.jpg', 'moved')],
              },
              details: { before: [], now: [{ label: 'Title', value: 'New title' }] },
            },
          ],
        },
      })
    );
    const [before, now] = out.split('>Now<');
    expect(before).toContain('(asked)');
    expect(now).not.toContain('(asked)');
    expect(now).toContain('2 Moved');
    expect(out).toContain('Title: New title');
  });
});

describe('the options of an Instagram post in the preview', () => {
  const frame = (instagram: object | undefined, format: MediaFormat = 'post') =>
    renderToStaticMarkup(
      createElement(ChannelPostFrame, {
        channel: {
          name: 'Aroma Shop',
          username: 'aroma.shop',
          picture: null,
          providerIdentifier: 'instagram',
          providerName: 'Instagram',
        },
        main: {
          key: 'main',
          content: '',
          media: [
            { id: 'm', url: '/a', type: format === 'reel' ? 'video' : 'image', format, alt: null },
          ],
        },
        comments: [],
        ...(instagram ? { options: { instagram } } : {}),
      })
    );
  const text = (html: string) => html.replace(/<[^>]+>/g, '');
  const tagged = (mediaId: string) => ({ mediaId, username: 'ravi', x: 0.5, y: 0.5 });

  it('shows who shares it, where it is and how many people are on it', () => {
    const place = { locationId: 'SECRET', locationName: 'Clay House' };
    const out = frame({ collaborators: ['asha'], ...place, userTags: [tagged('m'), tagged('x')] });
    expect(text(out)).toContain('aroma.shop and ashaClay House');
    expect(out).toContain('aria-label="1 person tagged"');
    expect(out).not.toContain('SECRET');
    expect(text(frame({ collaborators: ['asha', 'zoya'] }))).toContain('aroma.shop and 2 others');
  });

  it('marks a trial reel, and changes nothing for a post without options', () => {
    expect(frame({ trial: 'MANUAL' }, 'reel')).toContain('Trial reel');
    expect(frame(undefined, 'reel')).toBe(frame({}, 'reel'));
    expect(frame(undefined, 'reel')).not.toMatch(/Trial reel| and |tagged/);
  });
});
