import { describe, expect, it } from 'vitest';
import { isMetaMediaUrl, isShownMediaUrl, mediaLine, readInboxMessage } from './inbox-media';

const META = 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=abc';
const OWN = '/api/social/media/files/2026/12/5b0f.jpg';

describe('which addresses a screen may load', () => {
  it.each([
    [META, true],
    ['https://scontent.xx.fbcdn.net/v/a.jpg', true],
    ['https://scontent.cdninstagram.com/v/a.jpg', true],
    ['http://scontent.xx.fbcdn.net/a.jpg', false],
    ['https://fbcdn.net.evil.test/a.jpg', false],
    ['https://evilfbcdn.net/a.jpg', false],
    ['https://scontent.xx.fbcdn.net@evil.test/a.jpg', false],
    ['https://user@scontent.xx.fbcdn.net/a.jpg', false],
    ['https://scontent.xx.fbcdn.net:8443/a.jpg', false],
    ['javascript:alert(1)', false],
    ['not a link', false],
  ])('%s: %s', (url, shown) => {
    expect(isMetaMediaUrl(url)).toBe(shown);
    expect(isShownMediaUrl(url)).toBe(shown);
  });

  it('takes our stored files, and no other route of ours', () => {
    expect(isShownMediaUrl(OWN)).toBe(true);
    expect(isShownMediaUrl('/api/social/media/files/../../inbox')).toBe(false);
    expect(isShownMediaUrl('/api/auth/logout')).toBe(false);
    expect(isShownMediaUrl('//evil.test/api/social/media/files/a.jpg')).toBe(false);
  });
});

describe('readInboxMessage', () => {
  it('turns the lines of an older message into pictures', () => {
    expect(readInboxMessage(`[Image] ${META}\n[Video] ${META}`, null)).toEqual({
      body: '',
      media: [
        { type: 'image', url: META, name: null },
        { type: 'video', url: META, name: null },
      ],
    });
  });

  it('keeps as text what it cannot show', () => {
    for (const body of [
      '[Image] https://evil.test/a.jpg',
      '[Image]',
      `[Shared post] ${META}`,
      `Look: [Image] ${META}`,
      'Hello\nthere',
    ]) {
      expect(readInboxMessage(body, null)).toEqual({ body, media: [] });
    }
  });

  it('reads the media column and leaves the stand-in lines out', () => {
    const media = [
      { type: 'image', url: OWN, name: 'a.jpg' },
      { type: 'file', url: OWN, name: 'prices.pdf' },
    ];
    expect(readInboxMessage('[Image]', [media[0]])).toEqual({ body: '', media: [media[0]] });
    expect(readInboxMessage('[File] prices.pdf', [media[1]])).toEqual({
      body: '',
      media: [media[1]],
    });
    expect(readInboxMessage('This one?', [media[0]])).toEqual({
      body: 'This one?',
      media: [media[0]],
    });
  });

  it('never passes on a stored link to another host', () => {
    const bad = { type: 'image', url: 'https://evil.test/a.jpg', name: null };
    const body = `[Image] ${bad.url}`;
    expect(readInboxMessage(body, [bad, null, 'x', { type: 'script', url: OWN }])).toEqual({
      body,
      media: [],
    });
  });

  it('has a stand-in line for each kind', () => {
    expect(mediaLine({ type: 'image', name: 'a.jpg' })).toBe('[Image]');
    expect(mediaLine({ type: 'file', name: 'prices.pdf' })).toBe('[File] prices.pdf');
  });
});
