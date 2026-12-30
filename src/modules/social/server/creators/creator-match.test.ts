import { describe, expect, it } from 'vitest';
import type { OrderToMatch, OrderVisit } from '../post-sales/post-sales.match';
import { matchCreator, type CreatorContext } from './creator-match';

const [PRIYA, KABIR, POST] = ['aaaaaaaaaaa1', 'bbbbbbbbbbb2', 'ccccccccccc3'];
const context: CreatorContext = {
  codes: new Map([
    ['PRIYA10', { id: 'c1', collabId: 'priya', startsAt: new Date('2026-12-01T00:00:00Z') }],
    ['KABIR10', { id: 'c2', collabId: 'kabir', startsAt: new Date('2026-12-15T00:00:00Z') }],
  ]),
  links: new Map([
    [PRIYA, 'priya'],
    [KABIR, 'kabir'],
  ]),
};
const visit = (key: string | null): OrderVisit => ({
  source: 'Instagram',
  sourceType: null,
  utmParameters: null,
  landingPage: `https://asha.in/${key ? `?utm_source=creator&utm_content=pp-${key}` : ''}`,
});
const order = (extra: Partial<OrderToMatch> = {}): OrderToMatch => ({
  createdAt: '2026-12-20T10:00:00Z',
  discountCodes: [],
  journey: null,
  ...extra,
});
const journey = (firstVisit: OrderVisit | null, lastVisit: OrderVisit | null, ready = true) => ({
  journey: { ready, firstVisit, lastVisit },
});
const match = (extra: Partial<OrderToMatch>) => {
  const credit = matchCreator(order(extra), context);
  return credit && [credit.creatorCollabId, credit.creatorMatch, credit.creatorCodeId];
};

describe('matchCreator', () => {
  it('takes a code as typed, and lets it beat every link', () => {
    expect(match({ discountCodes: [' priya10 '] })).toEqual(['priya', 'code', 'c1']);
    expect(match({ discountCodes: ['PRIYA10'], ...journey(visit(KABIR), visit(KABIR)) })).toEqual([
      ...['priya', 'code', 'c1'],
    ]);
  });

  it('counts for the latest code that had started before the order', () => {
    const discountCodes = ['PRIYA10', 'KABIR10'];
    expect(match({ discountCodes })).toEqual(['kabir', 'code', 'c2']);
    expect(match({ discountCodes, createdAt: '2026-12-10T10:00:00Z' })).toEqual([
      ...['priya', 'code', 'c1'],
    ]);
    expect(match({ discountCodes, createdAt: '2026-11-30T10:00:00Z' })).toBeNull();
  });

  it('goes by the last click, then by the first, by the same rule as posts', () => {
    expect(match(journey(visit(PRIYA), visit(KABIR)))).toEqual(['kabir', 'last_click', null]);
    expect(match(journey(visit(PRIYA), visit(null)))).toEqual(['priya', 'first_click', null]);
    expect(match(journey(visit(PRIYA), null))).toEqual(['priya', 'last_click', null]);
  });

  it('knows nothing of links of posts, other keys, or a journey that is not ready', () => {
    expect(match(journey(visit(POST), visit(POST)))).toBeNull();
    expect(match(journey(visit(PRIYA), visit(PRIYA), false))).toBeNull();
    expect(match({})).toBeNull();
    expect(match({ discountCodes: ['OTHER'] })).toBeNull();
  });
});
