import { describe, expect, it } from 'vitest';
import { adMoney, buildAdAdvice, type AdAdviceCampaign, type AdAdviceWindow } from './ad-advice';

const none: AdAdviceWindow = { spend: 0, leads: 0, purchases: 0, purchaseValue: 0, clicks: 0, impressions: 0, frequency: null };

function campaign(name: string, last7: Partial<AdAdviceWindow>, over: Partial<AdAdviceCampaign> = {}): AdAdviceCampaign {
  return {
    id: name,
    name,
    objective: 'OUTCOME_LEADS',
    dailyBudget: null,
    firstSpendDate: '2026-12-01',
    last7: { ...none, ...last7 },
    prev7: none,
    learning: ['SUCCESS'],
    ...over,
  };
}

const run = (campaigns: AdAdviceCampaign[], over: Partial<Parameters<typeof buildAdAdvice>[0]> = {}) =>
  buildAdAdvice({ today: '2026-12-26', currency: 'INR', targetCpl: 200, targetRoas: 4, campaigns, ...over });
const verdicts = (a: ReturnType<typeof run>) => a.items.map((i) => i.verdict);

// The owner's own three campaigns.
const A = campaign('Digital marketing 24/8 Copy', { spend: 1077, leads: 10 });
const B = campaign('Performance marketing / UGC', { spend: 842, leads: 2 });
const C = campaign('UGC Copy', { spend: 225, leads: 0 }, { firstSpendDate: '2026-12-24' });

describe('ad advice', () => {
  it("matches what the owner wrote by hand: A best, B's budget to A, C left alone", () => {
    const advice = run([A, B, C]);
    expect(verdicts(advice)).toEqual(['scale', 'fix', 'wait']);
    expect(advice).toMatchObject({
      best: A.id,
      weakest: B.id,
      idleCount: 0,
      period: { from: '2026-12-19', to: '2026-12-25' },
    });
    const [a, b, c] = advice.items;
    expect(a!.line).toContain('10 leads, ₹108 per lead');
    expect(a!.line).toContain('20% tak hi');
    expect(b!.line).toContain('2 leads, ₹421 per lead');
    expect(b!.line).toContain('2.1 guna');
    expect(b!.line).toContain(`Iska thoda budget "${A.name}" mein daalein`);
    expect(c!.line).toContain('₹225 kharch, 0 leads. 24 Dec ko hi shuru hua hai. Kam se kam 2 din aur');
    expect(advice.topLine).toContain(`"${B.name}" ka thoda budget "${A.name}" mein daalein`);
    expect(advice.topLine).toContain(`"${C.name}" ko abhi waise hi chalne dein`);
  });

  it('waits while any active ad set is still learning, and moves no budget', () => {
    const advice = run([A, { ...B, learning: ['SUCCESS', 'LEARNING'] }, C]);
    expect(verdicts(advice)).toEqual(['scale', 'wait', 'wait']);
    expect(advice.weakest).toBeNull();
    expect(advice.topLine).not.toContain('daalein');
  });

  it('treats learning FAIL as a setup hint next to the verdict, not as a verdict', () => {
    const [, b] = run([A, { ...B, learning: ['FAIL'] }]).items;
    expect(b!.verdict).toBe('fix');
    expect(b!.line).toContain('ad sets kam karke ya audience badi karke');
  });

  it('zero leads: waits on little spend, fixes from 3x the target', () => {
    const advice = run([campaign('Small', { spend: 599 }), campaign('Big', { spend: 600 })]);
    expect(verdicts(advice)).toEqual(['wait', 'fix']);
    expect(advice.items[1]!.line).toContain('₹600 kharch, 0 leads. Target ₹200 ke hisaab se itne kharch mein 3 leads');
    // Nothing good to move the budget to.
    expect(advice.items[1]!.line).toContain('form check karein');
    expect(advice.items[1]!.reasons).toMatchObject({ costPerResult: null, costRatio: null });
  });

  it('keeps to the cost limits', () => {
    const at = (cost: number) => verdicts(run([campaign('X', { spend: cost * 10, leads: 10 })]))[0];
    expect([at(160), at(161), at(240), at(241), at(399), at(400)]).toEqual(['scale', 'keep', 'keep', 'watch', 'watch', 'fix']);
    // Cheap, but only four leads.
    expect(verdicts(run([campaign('X', { spend: 610, leads: 4 })]))).toEqual(['keep']);
  });

  it('counts first spend under 4 days ago as too new', () => {
    const since = (firstSpendDate: string) => verdicts(run([{ ...A, firstSpendDate }]))[0];
    expect([since('2026-12-26'), since('2026-12-23'), since('2026-12-22')]).toEqual(['wait', 'wait', 'scale']);
  });

  it('never suggests more than a 20% step, and none when the budget is not used', () => {
    expect(run([{ ...A, dailyBudget: 199 }]).items[0]!.line).toContain('(₹199 se ₹238 roz)');
    const unused = run([{ ...A, dailyBudget: 1000 }, B]);
    expect(unused.items[0]).toMatchObject({ verdict: 'scale' });
    expect(unused.items[0]!.line).toContain('badhane ki zaroorat nahi');
    expect(unused.items[1]!.line).not.toContain(A.name);
    expect(run([A]).items[0]!.line).toContain('ad set mein dekhein');
  });

  it('says what is missing without a target', () => {
    for (const targetCpl of [null, 0]) {
      const advice = run([A, C], { targetCpl });
      expect(verdicts(advice)).toEqual([null, 'wait']);
      expect(advice.items[0]!.line).toContain('target set nahi hai');
      expect(advice.best).toBeNull();
    }
  });

  it('judges sales by ROAS, only when purchases with a value exist', () => {
    const sale = (last7: Partial<AdAdviceWindow>) => campaign('S', last7, { objective: 'OUTCOME_SALES' });
    const good = run([sale({ spend: 2000, purchases: 10, purchaseValue: 12000 })]).items[0]!;
    expect(good.verdict).toBe('scale');
    expect(good.line).toContain('10 purchases, ₹1 kharch par ₹6 ki sale');
    expect(run([sale({ spend: 6000, purchases: 10, purchaseValue: 12000 })]).items[0]!.verdict).toBe('fix');
    expect(run([sale({ spend: 6000 })]).items[0]).toMatchObject({ verdict: null });
    expect(run([sale({ spend: 6000, purchases: 3 })]).items[0]!.line).toContain('keemat');
    // A lead campaign's budget never goes to a sales campaign.
    expect(run([sale({ spend: 2000, purchases: 10, purchaseValue: 12000 }), B]).items[1]!.line).not.toContain('"S"');
  });

  it('gives no verdict for other goals', () => {
    const advice = run([campaign('T', { spend: 500, clicks: 90 }, { objective: 'OUTCOME_TRAFFIC' })]);
    expect(advice.items[0]!.verdict).toBeNull();
    expect(advice.items[0]!.line).toContain('₹500 kharch, 90 clicks');
  });

  it('formats other currencies, and a broken code does not throw', () => {
    const advice = run([campaign('US', { spend: 13.5, leads: 10 })], { currency: 'USD', targetCpl: 5 });
    expect(advice.items[0]!.line).toContain('$1.35 per lead');
    expect(advice.items[0]!.line).not.toContain('₹');
    expect(adMoney(1234.5, 'JPY')).toBe('JP¥1,235');
    expect(adMoney(250, '??')).toBe('?? 250');
  });

  it('leaves out idle campaigns and survives empty or broken numbers', () => {
    expect(run([])).toMatchObject({ items: [], best: null, weakest: null });
    const idle = run([campaign('Old', {}), campaign('Never', {}, { firstSpendDate: null })]);
    expect(idle).toMatchObject({ items: [], idleCount: 2 });
    const broken = run([
      campaign('Broken', { spend: Number.NaN, leads: Number.POSITIVE_INFINITY }, { firstSpendDate: '2026-12-25' }),
      campaign('Tiny', { spend: 0.01, leads: 5, frequency: Number.NaN }, { dailyBudget: Number.NaN }),
    ]);
    expect(JSON.stringify(broken)).not.toMatch(/NaN|Infinity|undefined|null per/);
  });

  it('writes without dashes, jargon or promises', () => {
    const all = [
      run([{ ...A, dailyBudget: 200 }, B, C]),
      run([{ ...B, learning: ['LEARNING'] }]),
      run([campaign('X', { spend: 599 }, { learning: ['FAIL'] })]),
      run([campaign('X', { spend: 2800, leads: 10 })]),
      run([campaign('X', { spend: 2000, leads: 10 })]),
    ];
    // Campaign names are Meta's text; only our own words are checked.
    const text = all.flatMap((a) => [a.topLine, ...a.items.map((i) => i.line)]).join('\n');
    expect(text).not.toMatch(/[–—]| - |CPL|guarantee|zaroor milenge|sakte hain|sakti hain/i);
  });
});
