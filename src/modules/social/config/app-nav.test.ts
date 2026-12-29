import { describe, expect, it } from 'vitest';
import {
  findActiveNavItem,
  getSocialAppNavItem,
  socialAppNav,
  socialNavGroups,
  visibleNavGroups,
} from './app-nav';
import { GROWTH_TABS, parseGrowthTab } from './growth-tabs';
import { SOCIAL_BASE_PATH } from './navigation';

/** Pages and keys of the menu before it was grouped. None may get lost. */
const OLD_PAGES: Record<string, string> = {
  overview: 'overview',
  calendar: 'calendar',
  ai: 'ai',
  analytics: 'analytics',
  media: 'media',
  automation: 'automation',
  channels: 'channels',
  whatsapp: 'whatsapp',
  growth: 'growth',
  ops: 'ops',
  ads: 'ads',
  settings: 'settings',
  clients: 'clients',
  inbox: 'inbox',
  leads: 'leads',
  reports: 'reports',
  billing: 'billing',
  api: 'api',
};

const items = socialNavGroups.flatMap((group) => group.items);

function activeKey(address: string): string | undefined {
  const url = new URL(address, 'https://example.test');
  return findActiveNavItem(`${SOCIAL_BASE_PATH}${url.pathname}`, url.searchParams)?.key;
}

describe('social menu', () => {
  it('keeps every page of the old menu, once per page, and adds the new pages', () => {
    const pages = Object.fromEntries(socialAppNav.map((item) => [item.key, item.href]));
    const expected = Object.fromEntries(
      Object.entries({
        ...OLD_PAGES,
        bio: 'bio',
        insights: 'insights',
        'client-chat': 'client-chat',
        trends: 'trends',
        'ai-team': 'ai-team',
        research: 'research',
      }).map(([key, slug]) => [key, `${SOCIAL_BASE_PATH}/${slug}`])
    );
    expect(pages).toEqual(expected);
    expect(socialAppNav).toHaveLength(Object.keys(expected).length);
  });

  it('has unique keys and addresses inside the social app', () => {
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    expect(new Set(items.map((item) => item.href)).size).toBe(items.length);
    for (const item of items) expect(item.href.startsWith(`${SOCIAL_BASE_PATH}/`)).toBe(true);
  });

  it('only links to growth tabs that exist', () => {
    const tabs = items.filter((item) => item.match?.param === 'tab');
    expect(tabs.length).toBeGreaterThan(0);
    for (const item of tabs) expect(parseGrowthTab(item.match?.value)).toBe(item.match?.value);
  });

  it('hides Ads and Client desk from members only', () => {
    const keys = (role: 'OWNER' | 'ADMIN' | 'MEMBER') =>
      visibleNavGroups(role).flatMap((group) => group.items.map((item) => item.key));
    expect(keys('OWNER')).toEqual(items.map((item) => item.key));
    expect(keys('ADMIN')).toEqual(keys('OWNER'));
    const hidden = keys('OWNER').filter((key) => !keys('MEMBER').includes(key));
    expect(hidden.sort()).toEqual(['google-ads', 'meta-ads', 'ops']);
    expect(visibleNavGroups('MEMBER').some((group) => group.items.length === 0)).toBe(false);
  });

  it('shows Ads, not Client desk, to a member with the "View ads" right', () => {
    const keys = visibleNavGroups('MEMBER', true).flatMap((group) =>
      group.items.map((item) => item.key)
    );
    expect(items.map((item) => item.key).filter((key) => !keys.includes(key))).toEqual(['ops']);
  });

  it.each([
    ['/growth', 'growth'],
    ['/growth?tab=today', 'growth'],
    ['/growth?tab=blogs', 'blogs'],
    ['/growth?tab=performance', 'shopify'],
    ['/growth?tab=website&client=abc', 'website'],
    ['/growth?tab=reports', 'growth-reports'],
    ['/growth?tab=settings', 'growth'],
    ['/growth?tab=nope', 'growth'],
    ['/ads', 'meta-ads'],
    ['/ads?platform=meta', 'meta-ads'],
    ['/ads?platform=google', 'google-ads'],
    ['/clients/abc/portal', 'clients'],
    ['/client-chat?chat=abc', 'client-chat'],
    ['/analytics?tab=audience', 'analytics'],
    ['/ai', 'ai'],
    ['/ai-team', 'ai-team'],
    ['/api', 'api'],
  ])('marks one item for %s', (address, key) => {
    expect(activeKey(address)).toBe(key);
  });

  it('marks an item for every growth tab', () => {
    for (const tab of GROWTH_TABS) expect(activeKey(`/growth?tab=${tab.id}`)).toBeDefined();
  });

  it('marks nothing on an unknown page', () => {
    expect(activeKey('/nowhere')).toBeUndefined();
  });

  it('still finds one entry per path', () => {
    expect(getSocialAppNavItem(`${SOCIAL_BASE_PATH}/growth`)?.key).toBe('growth');
    expect(getSocialAppNavItem(`${SOCIAL_BASE_PATH}/ads`)?.key).toBe('ads');
    expect(getSocialAppNavItem(`${SOCIAL_BASE_PATH}/calendar`)?.showChannelsPanel).toBe(true);
    expect(getSocialAppNavItem(`${SOCIAL_BASE_PATH}/media`)?.showChannelsPanel).toBeUndefined();
  });
});
