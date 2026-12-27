import { describe, expect, it } from 'vitest';
import type { WebsiteVisitorInfo } from '../types/website-chat';
import {
  cleanWebsiteChannel,
  siteName,
  visitorLine,
  visitorPage,
  websiteChannelProblem,
} from './website-chat.client';

const now = Date.parse('2026-12-26T10:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function visitor(change: Partial<WebsiteVisitorInfo> = {}): WebsiteVisitorInfo {
  return {
    name: null,
    phone: null,
    pagePath: '/pricing',
    siteUrl: 'https://shop.example.com/',
    lastSeenAt: minutesAgo(1),
    endedAt: null,
    ...change,
  };
}

describe('visitorLine', () => {
  it('says when the visitor was last here', () => {
    expect(visitorLine(visitor(), now)).toMatch(/^They see it on the website\. Last seen .+\.$/);
    expect(visitorLine(visitor({ lastSeenAt: minutesAgo(30) }), now)).toContain('Last seen');
  });

  it('says that the visitor left, and gives the phone number when there is one', () => {
    const lastSeenAt = minutesAgo(31);
    expect(visitorLine(visitor({ lastSeenAt }), now)).toBe(
      'The visitor has left the page. They see your answer when they come back within 7 days.'
    );
    expect(visitorLine(visitor({ lastSeenAt, phone: '+91 98765 00000' }), now)).toBe(
      'The visitor has left the page. They see your answer when they come back within 7 days, or call +91 98765 00000.'
    );
  });

  it('does not promise an answer that nobody can read any more', () => {
    const lastSeenAt = minutesAgo(8 * 24 * 60);
    expect(visitorLine(visitor({ lastSeenAt }), now)).toBe(
      'The visitor left more than 7 days ago and can no longer open this chat.'
    );
    expect(visitorLine(visitor({ lastSeenAt, phone: '98765 00000' }), now)).toContain(
      'You can call 98765 00000.'
    );
  });

  it('is quiet once the chat has ended', () => {
    expect(visitorLine(visitor({ endedAt: minutesAgo(1) }), now)).toBeNull();
  });
});

describe('website address', () => {
  it('is shown the way people say it', () => {
    expect(siteName('https://shop.example.com/')).toBe('shop.example.com');
    expect(visitorPage(visitor())).toBe('shop.example.com/pricing');
    expect(visitorPage(visitor({ siteUrl: 'https://example.com/en' }))).toBe('example.com/pricing');
    expect(visitorPage(visitor({ pagePath: null }))).toBe('shop.example.com');
    expect(visitorPage(visitor({ pagePath: '/' }))).toBe('shop.example.com');
  });

  it('gets https:// when it was left out', () => {
    expect(cleanWebsiteChannel({ name: ' Shop ', siteUrl: ' example.com ' })).toEqual({
      name: 'Shop',
      siteUrl: 'https://example.com',
    });
  });

  it('says what is wrong with the form', () => {
    const problem = (name: string, siteUrl: string) => websiteChannelProblem({ name, siteUrl });
    expect(problem('Shop', 'example.com')).toBeNull();
    expect(problem('Shop', 'https://example.com/shop')).toBeNull();
    expect(problem(' ', 'https://example.com')).toContain('name');
    expect(problem('Shop', '')).toContain('address');
    expect(problem('Shop', 'my shop')).toContain('not a website address');
    expect(problem('Shop', 'localhost')).toContain('not a website address');
    expect(problem('Shop', 'http://example.com')).toContain('https://');
    expect(problem('Shop', `https://example.com/${'a'.repeat(255)}`)).toContain('too long');
  });
});
