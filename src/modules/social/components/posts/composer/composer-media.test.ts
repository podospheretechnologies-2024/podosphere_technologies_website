import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PostMedia } from '../../../types/post';
import { MediaStrip } from './media-strip';
import { videoLength } from './media-thumb';
import { firstProblem, PublishChecks } from './publish-checks';

const picture = (id: string, fields: Partial<PostMedia> = {}): PostMedia => ({
  id,
  url: `/${id}.jpg`,
  type: 'image',
  format: 'post',
  alt: null,
  mimeType: 'image/jpeg',
  ...fields,
});
const channel = (providerIdentifier: string) => ({
  id: providerIdentifier,
  name: `My ${providerIdentifier}`,
  providerIdentifier,
});

describe('MediaStrip', () => {
  const html = (media: PostMedia[]) =>
    renderToStaticMarkup(createElement(MediaStrip, { media, onChange: () => undefined }));

  it('numbers the slides and stops moving at both ends', () => {
    const out = html([picture('a'), picture('b')]);
    expect(out).toMatch(/disabled=""[^>]*aria-label="Move slide 1 earlier"/);
    expect(out).toMatch(/disabled=""[^>]*aria-label="Move slide 2 later"/);
    expect(out).not.toMatch(/disabled=""[^>]*aria-label="Move slide 1 later"/);
  });

  it('has nothing to move with one file', () => {
    expect(html([picture('a')])).not.toContain('Move');
  });
});

describe('PublishChecks', () => {
  const channels = [channel('instagram'), channel('facebook')];
  const html = (media: PostMedia[]) =>
    renderToStaticMarkup(
      createElement(PublishChecks, { channels, items: [{ content: 'Hi', media }] })
    );

  it('names the channel that would refuse a picture with a video', () => {
    const media = [picture('a'), picture('b', { type: 'video', mimeType: 'video/mp4' })];
    expect(html(media)).toMatch(/Fix this before.*My facebook: Facebook posts can have one video/);
    expect(firstProblem(channels, [{ content: 'Hi', media }])).toMatch(/^My facebook: /);
  });

  it('says nothing about a good post or an empty one', () => {
    expect(html([picture('a', { width: 1080, height: 1350 })])).toBe('');
    expect(html([])).toBe('');
  });
});

describe('videoLength', () => {
  it.each([
    [0.4, '0:00'],
    [9.9, '0:09'],
    [75, '1:15'],
    [900, '15:00'],
  ])('writes %s seconds as %s', (seconds, expected) => {
    expect(videoLength(seconds)).toBe(expected);
  });
});
