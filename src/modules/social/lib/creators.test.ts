import { describe, expect, it } from 'vitest';
import {
  creatorMessage,
  hasGaps,
  MESSAGE_KINDS,
  MESSAGE_LANGUAGES,
} from '../config/creator-messages';
import type { CreatorCollab } from '../types/creators';
import { estimateCost } from './creator-estimate';
import { messageValues } from './creator-message-values';
import { waitingOf } from './creator-waiting';

describe('estimateCost', () => {
  const none = { feeAmount: null, commissionPercent: null, productValue: null };
  const inr = (amount: number) => [{ currency: 'INR', amount }];

  it('adds fee, share of the sales and product', () => {
    const deal = { feeAmount: 4000, commissionPercent: 12.5, productValue: 999.99 };
    expect(estimateCost(deal, inr(20000), 'INR')).toEqual({ cost: 7499.99, salesPerUnit: 2.67 });
    expect(estimateCost(deal, [], 'INR')).toEqual({ cost: 4999.99, salesPerUnit: 0 });
  });

  it('has no ratio without a cost, or for sales in another currency', () => {
    expect(estimateCost(none, inr(500), 'INR')).toEqual({ cost: 0, salesPerUnit: null });
    const mixed = [...inr(500), { currency: 'USD', amount: 90 }];
    expect(estimateCost({ ...none, feeAmount: 100 }, mixed, 'INR').salesPerUnit).toBeNull();
  });
});

describe('waitingOf', () => {
  const today = '2026-12-28';
  type Input = Parameters<typeof waitingOf>[0];
  const row = (extra: Partial<Input['deliverables'][number]> = {}) => ({
    ...{ status: 'due' as const, statusSince: '2026-12-01', dueDate: null },
    disclosure: 'not_checked' as const,
    ...extra,
  });
  const waiting = (extra: Partial<Input>) =>
    waitingOf({ stage: 'posted', stageSince: '2026-12-01', deliverables: [], ...extra }, today).map(
      ({ kind, days, count }) => [kind, days, count]
    );

  it('waits 7 days for a product to go out', () => {
    expect(waiting({ stage: 'agreed', stageSince: '2026-12-22' })).toEqual([]);
    expect(waiting({ stage: 'agreed', stageSince: '2026-12-21' })).toEqual([
      ['product_not_sent', 7, 1],
    ]);
  });

  it('waits 10 days for content, unless some is here', () => {
    const sent = { stage: 'product_sent' as const, stageSince: '2026-12-18' };
    expect(waiting({ ...sent, stageSince: '2026-12-19' })).toEqual([]);
    expect(waiting({ ...sent, deliverables: [row()] })).toEqual([['nothing_received', 10, 1]]);
    const isHere = row({ status: 'received', statusSince: today });
    expect(waiting({ ...sent, deliverables: [row(), isHere] })).toEqual([]);
  });

  it('counts what is past its day, not what is due today', () => {
    const due = (dueDate: string) => row({ dueDate });
    expect(waiting({ deliverables: [due(today), due('2027-01-02')] })).toEqual([]);
    expect(waiting({ deliverables: [due('2026-12-27'), due('2026-12-20')] })).toEqual([
      ['past_due', 8, 2],
    ]);
    const posted = row({ status: 'posted', dueDate: '2026-12-01' });
    expect(waiting({ deliverables: [posted] })).toEqual([]);
  });

  it('waits 5 days for received content to be posted', () => {
    const since = (statusSince: string) => row({ status: 'received', statusSince });
    expect(waiting({ deliverables: [since('2026-12-24'), since('2026-12-23')] })).toEqual([
      ['not_posted', 5, 1],
    ]);
    // Without a list of deliverables, the stage says it.
    expect(waiting({ stage: 'content_received', stageSince: '2026-12-20' })).toEqual([
      ['not_posted', 8, 1],
    ]);
  });

  it('names posts without an ad label, and nothing that is closed', () => {
    const deliverables = [
      row({ status: 'posted', disclosure: 'missing' }),
      row({ status: 'posted' }),
    ];
    expect(waiting({ deliverables })).toEqual([['label_missing', null, 1]]);
    expect(waiting({ stage: 'closed', deliverables })).toEqual([]);
  });
});

describe('messages', () => {
  const collab = (extra: Partial<CreatorCollab> = {}) =>
    ({
      ...{ dealType: 'paid', feeAmount: 8000, commissionPercent: 10, productValue: null },
      creator: { name: 'Priya' },
      deliverables: [
        { kind: 'reel', status: 'posted', dueDate: '2026-12-20' },
        { kind: 'story', status: 'due', dueDate: '2027-01-04' },
        { kind: 'story', status: 'due', dueDate: '2027-01-02' },
      ],
      codes: [{ code: 'PRIYA10' }],
      link: { shortUrl: 'https://app.test/l/abc' },
      ...extra,
    }) as CreatorCollab;
  const all = (kind: (typeof MESSAGE_KINDS)[number]['id'], from = collab()) =>
    MESSAGE_LANGUAGES.map(({ value: language }) =>
      creatorMessage(
        kind,
        language,
        messageValues(from, { kind, language, brand: 'Asha', currency: 'INR' })
      )
    );

  it.each(MESSAGE_KINDS)('fills in "$label" in every language', ({ id }) => {
    for (const text of all(id)) {
      expect(text).toContain('Priya');
      expect(text).not.toMatch(/[{}]|undefined|null|[\u2013\u2014]/);
      expect(text.length).toBeLessThan(600);
    }
  });

  it('says what was agreed, and asks only for what is still to come', () => {
    const [en, hi, hinglish] = all('terms');
    expect(en).toContain('₹8,000 + 10% commission on tracked orders');
    // Every deliverable with its own date.
    expect(en).toContain('- 1 reel: 20 December\n- 1 story: 2 January\n- 1 story: 4 January\n');
    expect(hi).toContain('- 1 रील: 20 दिसंबर\n- 1 स्टोरी: 2 जनवरी\n- 1 स्टोरी: 4 जनवरी\n');
    expect(hinglish).toContain('- 1 reel: 20 December\n- 1 story: 2 January\n');
    for (const text of all('content')) expect(text).not.toMatch(/reel|रील/);
    for (const text of all('sent')) expect(text).toMatch(/PRIYA10[\s\S]*app\.test\/l\/abc/);
  });

  const due = (kind: string, dueDate: string | null) => ({ kind, status: 'due', dueDate });
  const withDue = (...rows: ReturnType<typeof due>[]) =>
    collab({ deliverables: rows as unknown as CreatorCollab['deliverables'] });

  it('reminds of one date for all, or of each with its own', () => {
    const [en, hi, hinglish] = all('content', withDue(due('reel', '2027-01-02')));
    expect(en).toContain('about 1 reel for Asha. We had planned it for 2 January.');
    expect(hi).toContain(
      '1 रील के बारे में एक छोटा सा रिमाइंडर है। इसके लिए 2 जनवरी की तारीख सोची थी।'
    );
    expect(hinglish).toContain(
      '1 reel ke baare mein ek chhota sa reminder hai. Iske liye 2 January ki date sochi thi.'
    );
    const rows = withDue(due('story', '2027-01-04'), due('reel', '2027-01-02'), due('post', null));
    const [several] = all('content', rows);
    expect(several).toContain('1 reel (2 January), 1 story (4 January), 1 post ([date]) for Asha.');
    expect(several).not.toContain('planned it for');
  });

  it('never leaves out what the desk has no word for', () => {
    const rows = withDue(due('reel', '2027-01-02'), due('other', '2027-01-02'));
    const [en, hi, hinglish] = all('terms', rows);
    expect(en).toContain('- 1 reel: 2 January\n- [what else they make]: 2 January');
    expect(hi).toContain('- [और क्या बनाना है]: 2 जनवरी');
    expect(hinglish).toContain('- [aur kya banana hai]: 2 January');
    expect(all('content', rows)[0]).toContain('about 1 reel, [what else they make] for');
    for (const text of [en, hi, hinglish]) expect(hasGaps(text!)).toBe(true);
  });

  it('asks to check the terms and leaves room for a no', () => {
    const [, hi, hinglish] = all('terms');
    expect(hi).toContain('हमारी समझ से बात यह हुई है, कृपया देख लीजिए:');
    expect(hinglish).toContain('Hamari samajh se baat yeh hui hai, please dekh lijiye:');
    expect(all('first')[1]).toContain('अगर अभी संभव न हो, तो भी कोई बात नहीं');
    expect(all('first')[2]).toContain('Agar abhi possible na ho, to bhi koi baat nahi');
  });

  it('leaves a gap in brackets for what is not known', () => {
    const [en] = all(
      'terms',
      collab({ feeAmount: null, commissionPercent: null, deliverables: [] })
    );
    expect(en).toContain('- [what they make]: [date]');
    expect(en).toContain('[what they get]');
    expect(hasGaps(en!)).toBe(true);
    expect(hasGaps(all('first')[0]!)).toBe(false);
  });
});
