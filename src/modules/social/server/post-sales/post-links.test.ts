import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test' }) }));
const db = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof fakeTable>>);
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import type { PublishItem } from '../integrations/core/social-provider.interface';
import { youtubeVideo } from '../integrations/providers/google/youtube-video';
import { buildDestinationUrl } from '../short-links/short-link.service';
import { postLinks, type LinkedPost } from './post-links';
import { fakeTable } from './post-sales.fake-db';
import { trackKeyOf } from './post-sales.match';

const PAGE = 'https://asha.in/products/serum?variant=2';
const SHORT = /^https:\/\/app\.test\/l\/([\w-]{8})$/;
const channels: Record<string, string> = {
  fb: 'facebook',
  ig: 'instagram',
  li: 'linkedin-page',
  pin: 'pinterest',
  yt: 'youtube',
};
const post = (integrationId = 'fb', extra: Partial<LinkedPost> = {}): LinkedPost => ({
  id: 'post-1',
  organizationId: 'org-a',
  customerId: 'client-a',
  group: 'group-1',
  integrationId,
  integration: { providerIdentifier: channels[integrationId]! },
  customer: { name: 'Asha Beauty' },
  ...extra,
});
const limits = (max: number) => ({ maxLength: () => max });
const publish = async (content: string, by = post(), max = 5000) =>
  (await postLinks.rewriteForPublish(by, { content, media: [] }, limits(max))).content;
const saved = () => db.socialShortLink.rows;

beforeEach(() => {
  db.socialShortLink = fakeTable({
    clicks: 0,
    deletedAt: null,
    postGroup: null,
    integrationId: null,
  });
  db.socialShopifyStore = fakeTable();
  db.socialShopifyStore.rows.push({
    organizationId: 'org-a',
    customerId: 'client-a',
    primaryUrl: 'https://www.asha.in',
    shopDomain: 'asha.myshopify.com',
    postLinkTracking: true,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('links to the store in a published post', () => {
  it('changes only the address, and the new one leads to the page with the key', async () => {
    const text = await publish(`New serum 🎉\n(${PAGE}). Shop now!`);
    const url = /\((.*)\)/.exec(text)![1]!;
    expect(text).toBe(`New serum 🎉\n(${url}). Shop now!`);
    expect(url).toMatch(SHORT);
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      postGroup: 'group-1',
      integrationId: 'fb',
      kind: 'post',
      targetUrl: PAGE,
      trackKey: expect.stringMatching(/^[0-9a-z]{12}$/),
    });
    const target = new URL(buildDestinationUrl(saved()[0] as never));
    expect(Object.fromEntries(target.searchParams)).toEqual({
      variant: '2',
      utm_source: 'facebook',
      utm_medium: 'social',
      utm_campaign: 'asha-beauty',
      utm_content: `pp-${saved()[0]!.trackKey}`,
    });
  });

  it('keeps a utm_content of the address and adds the key beside it', async () => {
    await publish('https://asha.in/?utm_content=autumn&utm_source=mine');
    const target = buildDestinationUrl(saved()[0] as never);
    const params = Object.fromEntries(new URL(target).searchParams);
    expect(params).toMatchObject({ utm_content: 'autumn', utm_source: 'mine' });
    const visit = { source: null, sourceType: null, utmParameters: null, landingPage: target };
    expect(trackKeyOf(visit)).toBe(saved()[0]!.trackKey);
  });

  it.each(['https://asha.in/a', 'https://WWW.asha.in/a', 'http://asha.myshopify.com/a'])(
    'knows %s as the store',
    async (url) => {
      expect(await publish(url)).toMatch(SHORT);
    }
  );

  it.each([
    'https://blog.asha.in/a',
    'https://asha.in.evil.test/a',
    'https://asha.in@evil.test/a',
    'https://user@asha.in/a',
    'https://asha.in:8443/a',
    'https://notasha.in/a',
    'asha.in/products/serum',
    'https://asha.in/products/कुर्ता',
    'https://other.test/?to=https://asha.in/a',
    'https://other.test/web/https://asha.in/a',
    // One odd address or two links typed together: nobody can tell.
    'https://asha.in/https://wa.me/911',
  ])('leaves %s alone', async (url) => {
    expect(await publish(`See ${url}`)).toBe(`See ${url}`);
    expect(saved()).toHaveLength(0);
  });

  it('finds the end of a link before an emoji, a full stop and a Hindi danda', async () => {
    const text = await publish('https://asha.in/a👉 https://asha.in/a। https://asha.in/set_(2)');
    const [first, second, third] = text.split(' ');
    expect(first).toMatch(/^https:\/\/app\.test\/l\/[\w-]{8}👉$/u);
    expect(second).toBe(first!.replace('👉', '।'));
    expect(third).toMatch(SHORT);
    expect(saved().map((row) => row.targetUrl)).toEqual([
      'https://asha.in/a',
      'https://asha.in/set_(2)',
    ]);
  });

  it('takes links without a space between them one by one', async () => {
    expect(await publish('https://asha.in/c,https://wa.me/911')).toMatch(
      /^https:\/\/app\.test\/l\/[\w-]{8},https:\/\/wa\.me\/911$/
    );
    expect(await publish('https://wa.me/911|https://asha.in/c')).toMatch(
      /^https:\/\/wa\.me\/911\|https:\/\/app\.test\/l\/[\w-]{8}$/
    );
    await publish('https://asha.in/login?next=https://asha.in/b');
    expect(saved().map((row) => row.targetUrl)).toEqual([
      'https://asha.in/c',
      'https://asha.in/login?next=https://asha.in/b',
    ]);
  });

  it('gives the same link on a retry, and another one to another channel, post or page', async () => {
    const first = await publish(PAGE);
    expect(await publish(PAGE)).toBe(first);
    expect(saved()).toHaveLength(1);
    // A repeated post is a copy with a new group.
    const others = [
      await publish(PAGE, post('li')),
      await publish(PAGE, post('fb', { group: 'group-2' })),
      await publish(PAGE.toUpperCase().replace('HTTPS', 'https')),
    ];
    expect(new Set([first, ...others]).size).toBe(4);
  });

  it('leaves the link of a creator in a post, so its orders still count for them', async () => {
    saved().push({
      ...{ id: 'c', organizationId: 'org-a', customerId: 'client-a', code: 'creator1' },
      ...{ kind: 'creator', targetUrl: PAGE, deletedAt: null, postGroup: null },
    });
    const text = 'Go https://app.test/l/creator1';
    expect(await publish(text)).toBe(text);
    expect(saved()).toHaveLength(1);
  });

  it('swaps a pasted short link of this client for the post’s own', async () => {
    const pasted = {
      ...{ id: 'old', organizationId: 'org-a', customerId: 'client-a', code: 'pasted12' },
      ...{ targetUrl: PAGE, utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'diwali' },
      ...{
        utmTerm: null,
        utmContent: 'video',
        postGroup: null,
        integrationId: null,
        deletedAt: null,
      },
    };
    saved().push(pasted);
    const text = await publish('Go https://app.test/l/pasted12');
    expect(text).not.toContain('pasted12');
    expect(saved()).toHaveLength(2);
    expect(saved()[1]).toMatchObject({
      targetUrl: PAGE,
      utmSource: 'facebook',
      utmCampaign: 'diwali',
      utmContent: 'video',
      postGroup: 'group-1',
    });
    expect(saved()[0]).toEqual(pasted);
    // The post's own link stays, and so does one of another client.
    expect(await publish(text)).toBe(text);
    pasted.customerId = 'client-b';
    expect(await publish('Go https://app.test/l/pasted12')).toBe('Go https://app.test/l/pasted12');
    expect(saved()).toHaveLength(2);
  });

  it('never touches Instagram', async () => {
    expect(await publish(PAGE, post('ig'))).toBe(PAGE);
    expect(await postLinks.rewriteComment(post('ig'), PAGE, limits(2200))).toBe(PAGE);
    expect(saved()).toHaveLength(0);
  });

  it('gives a pin the full tagged address and leaves its description', async () => {
    const options = { pinterest: { boardId: 'b1', link: PAGE } };
    const item: PublishItem = { content: PAGE, media: [], options };
    const out = await postLinks.rewriteForPublish(post('pin'), item, limits(500));
    expect(out.content).toBe(PAGE);
    expect(out.options!.pinterest!.boardId).toBe('b1');
    expect(new URL(out.options!.pinterest!.link!).searchParams.get('utm_content')).toBe(
      `pp-${saved()[0]!.trackKey}`
    );
    expect(options.pinterest.link).toBe(PAGE);
    expect(await postLinks.rewriteForPublish(post('pin'), item, limits(500))).toEqual(out);
  });

  it('swaps links in the first comment within what a comment takes', async () => {
    expect(await postLinks.rewriteComment(post('li'), PAGE, limits(3000))).toMatch(SHORT);
    const long = `${'a'.repeat(1230)} https://asha.in`;
    expect(await postLinks.rewriteComment(post('li'), long, limits(3000))).toBe(long);
  });

  it('keeps the text when the new one would be too long, and saves no link for it', async () => {
    const text = `${'a'.repeat(480)} https://asha.in/a`;
    expect(text.length).toBeLessThan(500);
    expect(await publish(text, post(), 500)).toBe(text);
    expect(saved()).toHaveLength(0);
    // Shorter than before is fine at any length.
    const longLink = `${'a'.repeat(480)} https://asha.in/${'b'.repeat(80)}`;
    expect(await publish(longLink, post(), 500)).not.toBe(longLink);
  });

  it('counts bytes for a YouTube description', async () => {
    // 4,800 bytes in 1,600 characters, and YouTube takes 5,000 bytes.
    const hindi = 'क'.repeat(1600);
    const video = post('yt');
    const links = (count: number) => Array(count).fill('https://asha.in/a').join(' ');
    expect(await publish(`${hindi} ${links(11)}`, video)).toBe(`${hindi} ${links(11)}`);
    expect(saved()).toHaveLength(0);
    expect(await publish(`${hindi} ${links(2)}`, video)).not.toContain('asha.in');
    // Already too long: a shorter text is no worse.
    const long = `${hindi} https://asha.in/${'b'.repeat(300)}`;
    expect(await publish(long, video)).toMatch(/app\.test/);
  });

  it('keeps the text as written, for titles that are made from it', async () => {
    const item: PublishItem = { content: PAGE, media: [] };
    const out = await postLinks.rewriteForPublish(post('yt'), item, limits(5000));
    expect(out.content).toMatch(SHORT);
    expect(out.writtenContent).toBe(PAGE);
    expect(youtubeVideo(out.content, {}, out.writtenContent).snippet).toEqual({
      title: PAGE,
      description: out.content,
    });
    const other: PublishItem = { content: 'No link', media: [] };
    expect(await postLinks.rewriteForPublish(post('yt'), other, limits(5000))).toBe(other);
  });

  it('changes nothing with the switch off, without a store or without a client', async () => {
    const item: PublishItem = { content: PAGE, media: [] };
    db.socialShopifyStore.rows[0]!.postLinkTracking = false;
    expect(await postLinks.rewriteForPublish(post(), item, limits(500))).toBe(item);
    db.socialShopifyStore.rows[0]!.postLinkTracking = true;
    for (const by of [
      post('fb', { customerId: 'client-b' }),
      post('fb', { organizationId: 'org-b' }),
      post('fb', { customerId: null }),
    ]) {
      expect(await postLinks.rewriteForPublish(by, item, limits(500))).toBe(item);
    }
    expect(saved()).toHaveLength(0);
  });

  it('sends the original when anything breaks', async () => {
    const item: PublishItem = { content: PAGE, media: [] };
    db.socialShortLink.create = async () => {
      throw new Error('database is away');
    };
    expect(await postLinks.rewriteForPublish(post(), item, limits(500))).toBe(item);
    expect(await postLinks.rewriteComment(post(), PAGE, limits(500))).toBe(PAGE);
  });

  it('makes a bio link only to this store, once', async () => {
    const owned = { ...post('ig'), customerId: 'client-a' };
    const link = await postLinks.create(owned, 'bio', undefined);
    expect(link).toMatchObject({
      kind: 'bio',
      targetUrl: 'https://www.asha.in',
      integrationId: 'ig',
    });
    expect(await postLinks.create(owned, 'bio', undefined)).toBe(link);
    expect(await postLinks.create(owned, 'dm', undefined)).not.toBe(link);
    await expect(postLinks.create(owned, 'bio', 'https://evil.test')).rejects.toThrow(/must be on/);
  });
});
