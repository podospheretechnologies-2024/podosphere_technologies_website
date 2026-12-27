import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LinkedInOptions } from '../../../../config/channel-options';
import type { ChannelItem } from '../../../../types/integration';
import type { PostMedia } from '../../../../types/post';
import { LinkedInPanel } from './linkedin-panel';

const channel = {
  providerIdentifier: 'linkedin-page',
  providerName: 'LinkedIn Page',
  name: 'Shop',
};
const file = (type: 'image' | 'video') => ({ type }) as PostMedia;

const html = (value: LinkedInOptions, media: PostMedia[]) =>
  renderToStaticMarkup(
    createElement(LinkedInPanel, {
      value,
      media,
      onChange: () => {},
      integration: channel as ChannelItem,
      disabled: false,
    })
  );

describe('LinkedInPanel', () => {
  it('offers the document from two images on, and never for a video', () => {
    expect(html({}, [])).toBe('');
    expect(html({}, [file('image')])).toBe('');
    expect(html({}, [file('video'), file('image')])).toBe('');
    const out = html({}, [file('image'), file('image')]);
    expect(out).toContain('Post as swipeable document');
    expect(out).toContain('3,000 characters, 20 images and 300 pages');
    expect(out).not.toContain('Document title');
  });

  it('asks for a title once it is on', () => {
    const value = { asDocument: true, documentTitle: 'Lookbook' };
    const out = html(value, [file('image'), file('image')]);
    expect(out).toContain('value="Lookbook"');
    expect(out).not.toContain('role="alert"');
  });

  it('can still be switched off after images were removed', () => {
    const out = html({ asDocument: true }, [file('image')]);
    expect(out).toContain('type="checkbox"');
    expect(out).toContain('at least 2 images');
  });
});
