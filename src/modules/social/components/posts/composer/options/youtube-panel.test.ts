import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { YouTubeOptions } from '../../../../config/channel-options';
import type { ChannelItem } from '../../../../types/integration';
import type { PostMedia } from '../../../../types/post';
import { isYouTubeShort, thumbnailPickProblem, YouTubePanel } from './youtube-panel';

const video: PostMedia = { id: 'v', url: '/v.mp4', type: 'video', alt: null };
const html = (value: YouTubeOptions, media: PostMedia[] = [video]) =>
  renderToStaticMarkup(
    createElement(YouTubePanel, {
      value,
      media,
      onChange: () => {},
      disabled: false,
      integration: {
        id: 'yt',
        name: 'Client TV',
        providerIdentifier: 'youtube',
        providerName: 'YouTube',
      } as ChannelItem,
    })
  );
/** Labels of the answers that are chosen. */
const chosen = (markup: string) =>
  [...markup.matchAll(/aria-checked="true"[^>]*>([^<]+)</g)].map(([, label]) => label);

describe('YouTubePanel', () => {
  it('shows what goes out when nothing is filled in', () => {
    const out = html({});
    expect(out).toContain('0 / 100');
    expect(out).toMatch(/<option value="public" selected="">Public/);
    expect(chosen(out)).toEqual(['As set on the channel', 'No']);
    expect(out).toContain('Choose picture');
    expect(out).not.toContain('Pictures in this post');
  });

  it('shows what was saved', () => {
    const out = html({
      title: 'Film >',
      privacy: 'private',
      tags: ['winter coats'],
      madeForKids: false,
      synthetic: true,
      thumbnailMediaId: 'm',
    });
    expect(out).toContain('6 / 100');
    expect(out).toContain('The title cannot have &lt; or &gt;');
    expect(out).toMatch(/<option value="private" selected="">/);
    expect(out).toContain('14 of 500 characters used');
    // The picker inside the closed dialog has no answers, so these are the two of the panel.
    expect(chosen(out)).toEqual(['No', 'Yes']);
    expect(out).toContain('Own picture chosen');
  });

  it('says that pictures next to the video stay behind', () => {
    const image: PostMedia = { id: 'i', url: '/i.png', type: 'image', alt: null };
    expect(html({}, [video, image])).toContain('Pictures in this post are not sent to YouTube');
  });

  it('says that only the first of several videos goes out', () => {
    const out = html({}, [video, { ...video, id: 'v2' }]);
    expect(out).toContain('Only the first video goes out on YouTube');
    expect(out).not.toContain('Pictures in this post');
    expect(html({})).not.toContain('Only the first video');
  });
});

it('knows a Short by its shape and length', () => {
  expect(isYouTubeShort(1080, 1920, 180)).toBe(true);
  expect(isYouTubeShort(1080, 1080, 30)).toBe(true);
  expect(isYouTubeShort(1920, 1080, 30)).toBe(false);
  expect(isYouTubeShort(1080, 1920, 181)).toBe(false);
  expect(isYouTubeShort(0, 0, 30)).toBe(false);
});

it('takes only a JPG or PNG as the thumbnail', () => {
  expect(thumbnailPickProblem({ type: 'image', url: '/a/b.PNG' })).toBeNull();
  expect(thumbnailPickProblem({ type: 'image', url: '/a/b.webp' })).toMatch(/JPG or PNG/);
  expect(thumbnailPickProblem(video)).toMatch(/JPG or PNG/);
});
