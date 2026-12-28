import { describe, expect, it } from 'vitest';
import {
  matchOrder,
  normalizeCode,
  trackKeyOf,
  type MatchContext,
  type OrderToMatch,
  type OrderVisit,
} from './post-sales.match';

const KEY_A = 'aaaaaaaaaaa1';
const KEY_B = 'bbbbbbbbbbb2';

const visit = (extra: Partial<OrderVisit> = {}): OrderVisit => ({
  source: 'direct',
  sourceType: null,
  utmParameters: null,
  landingPage: '/',
  ...extra,
});
const utm = (extra: Partial<NonNullable<OrderVisit['utmParameters']>>) =>
  visit({
    utmParameters: {
      source: null,
      medium: null,
      campaign: null,
      term: null,
      content: null,
      ...extra,
    },
  });
const clicked = (key: string) =>
  utm({ source: 'facebook', medium: 'social', content: `pp-${key}` });

const order = (
  journey: Partial<NonNullable<OrderToMatch['journey']>> | null,
  discountCodes: string[] = []
): OrderToMatch => ({
  createdAt: '2026-12-20T10:00:00Z',
  discountCodes,
  journey: journey && { ready: true, firstVisit: null, lastVisit: null, ...journey },
});

const code = (postGroup: string, publishedAt: string) => ({
  id: `code-${postGroup}`,
  code: 'REEL10',
  postGroup,
  publishedAt: new Date(publishedAt),
});
const context: MatchContext = {
  codes: new Map([
    ['REEL10', [code('old', '2026-12-01T00:00:00Z'), code('new', '2026-12-15T00:00:00Z')]],
  ]),
  links: new Map([
    [KEY_A, { id: 'link-a', postGroup: 'post-a', integrationId: 'fb', provider: 'facebook' }],
    [KEY_B, { id: 'link-b', postGroup: 'post-b', integrationId: 'ig', provider: 'instagram' }],
  ]),
};
const match = (input: OrderToMatch) => matchOrder(input, context);

describe('matchOrder', () => {
  it('takes the code before any click', () => {
    const both = { firstVisit: clicked(KEY_A), lastVisit: clicked(KEY_A) };
    expect(match(order(both, ['reel10 ']))).toMatchObject({
      match: 'code',
      postGroup: 'new',
      salesCodeId: 'code-new',
      shortLinkId: null,
      journeyKnown: true,
    });
  });

  it('gives a shared code to the latest post that was out before the order', () => {
    const at = (createdAt: string) => match({ ...order(null, ['REEL10']), createdAt });
    expect(at('2026-12-15T00:00:00Z').postGroup).toBe('new');
    expect(at('2026-12-14T23:59:59Z').postGroup).toBe('old');
  });

  it('does not count a code before its post was out', () => {
    const early = { ...order(null, ['REEL10']), createdAt: '2026-11-30T00:00:00Z' };
    expect(match(early)).toMatchObject({ match: 'unknown', postGroup: null, salesCodeId: null });
  });

  it('takes the last click before the earlier one', () => {
    expect(match(order({ firstVisit: clicked(KEY_A), lastVisit: clicked(KEY_B) }))).toMatchObject({
      match: 'last_click',
      postGroup: 'post-b',
      integrationId: 'ig',
      shortLinkId: 'link-b',
      channel: 'instagram',
    });
  });

  it('takes the only visit for the last one', () => {
    expect(match(order({ firstVisit: clicked(KEY_A), lastVisit: null })).match).toBe('last_click');
  });

  it('calls it an earlier click when the last visit was another one, even from a platform', () => {
    for (const lastVisit of [visit(), utm({ source: 'instagram' })]) {
      expect(match(order({ firstVisit: clicked(KEY_A), lastVisit }))).toMatchObject({
        match: 'first_click',
        postGroup: 'post-a',
        journeyKnown: true,
      });
    }
  });

  it('knows only the channel without a key, also with a key that is not this client’s', () => {
    for (const lastVisit of [
      utm({ source: 'ig', medium: 'social', content: 'link_in_bio' }),
      utm({ source: 'instagram', content: 'pp-zzzzzzzzzzz9' }),
      visit({ source: 'Instagram' }),
      visit({ source: 'https://l.instagram.com/' }),
    ]) {
      expect(match(order({ lastVisit }))).toEqual({
        match: 'channel',
        channel: 'instagram',
        postGroup: null,
        integrationId: null,
        shortLinkId: null,
        salesCodeId: null,
        journeyKnown: true,
      });
    }
    expect(match(order({ lastVisit: utm({ source: 'linkedin-page' }) })).channel).toBe('linkedin');
  });

  it('counts ads, search and direct visits as other sources', () => {
    for (const lastVisit of [
      visit({ source: 'Google', sourceType: 'SEO' }),
      visit(),
      utm({ source: 'facebook', medium: 'paid_social' }),
      utm({ source: 'ig', medium: 'cpc' }),
      visit({ source: 'Facebook', sourceType: 'AD' }),
      visit({ source: 'instagram-lovers.example' }),
    ]) {
      expect(match(order({ lastVisit }))).toMatchObject({
        match: 'other',
        channel: null,
        journeyKnown: true,
      });
    }
  });

  it('says not known without a journey, with one that is not ready, and with an empty one', () => {
    for (const journey of [
      null,
      { ready: false, lastVisit: clicked(KEY_A), firstVisit: clicked(KEY_A) },
      {},
    ]) {
      expect(match(order(journey))).toMatchObject({
        match: 'unknown',
        postGroup: null,
        journeyKnown: false,
      });
    }
  });
});

describe('trackKeyOf', () => {
  it('reads utm_content first, then utm_content and pp of the landing page', () => {
    expect(trackKeyOf(clicked(KEY_A))).toBe(KEY_A);
    expect(trackKeyOf(visit({ landingPage: `/products/x?utm_content=pp-${KEY_A}` }))).toBe(KEY_A);
    const own = {
      ...utm({ content: 'autumn' }),
      landingPage: `https://s.in/?utm_content=autumn&pp=${KEY_B}`,
    };
    expect(trackKeyOf(own)).toBe(KEY_B);
  });

  it('takes nothing that does not look like a key', () => {
    for (const landingPage of [
      '/?pp=',
      '/?pp=1%27OR1',
      `/?pp=${KEY_A}0`,
      '/?utm_content=pp-',
      'http://[',
      null,
    ]) {
      expect(trackKeyOf(visit({ landingPage }))).toBeNull();
    }
    expect(trackKeyOf(null)).toBeNull();
  });
});

it('compares codes in capitals', () => {
  expect(normalizeCode('  Diwali20 ')).toBe('DIWALI20');
});
