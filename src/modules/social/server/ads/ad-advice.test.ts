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
    recentDays: [none, none, none],
    sameDaysBefore: none,
    adSetEdits: ['2026-12-01'],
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

/** `last` and `prev` are whole weeks at an even pace; `recent` replaces each of the last 3 days. */
function trend(
  name: string,
  last: Partial<AdAdviceWindow>,
  prev: Partial<AdAdviceWindow>,
  recent: Partial<AdAdviceWindow> | null,
  over: Partial<AdAdviceCampaign> = {}
): AdAdviceCampaign {
  const part = (w: Partial<AdAdviceWindow>, days: number) =>
    ({ ...none, ...Object.fromEntries(Object.entries(w).map(([k, v]) => [k, k === 'frequency' ? v : (v! * days) / 7])) }) as AdAdviceWindow;
  const day = recent ? { ...none, ...recent } : part(last, 1);
  return campaign(name, last, { prev7: { ...none, ...prev }, recentDays: [day, day, day], sameDaysBefore: part(prev, 3), ...over });
}

const TROUBLE = {
  // Spent 100 a day, then nothing for 3 days.
  delivery: trend('Stopped', { spend: 420, leads: 5 }, { spend: 700, leads: 8 }, { spend: 5 }),
  // Seen more often, fewer clicks, 50% dearer.
  fatigue: trend(
    'Tired',
    { spend: 1200, leads: 8, clicks: 60, impressions: 10000, frequency: 1.5 },
    { spend: 1000, leads: 10, clicks: 100, impressions: 10000, frequency: 1.2 },
    null
  ),
  // 50% more spend, same clicks per rupee, fewer leads per click.
  conversion: trend(
    'Form',
    { spend: 1500, leads: 10, clicks: 150, impressions: 15000, frequency: 1.2 },
    { spend: 1000, leads: 10, clicks: 100, impressions: 10000, frequency: 1.2 },
    null
  ),
  // 100 per lead last week, 200 per lead on each of the last 3 days.
  cost: trend(
    'Jump',
    { spend: 2800, leads: 20 },
    { spend: 2800, leads: 28 },
    { spend: 400, leads: 2 }
  ),
};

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
    const [, b] = run([A, { ...B, learning: ['FAIL'], adSetEdits: [null, null] }]).items;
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
      ...Object.values(TROUBLE).map((c) => run([c])),
      run([{ ...TROUBLE.cost, adSetEdits: ['2026-12-21'] }]),
      run([{ ...B, dailyBudget: 200, adSetEdits: [null, null] }]),
    ];
    // Campaign names are Meta's text; only our own words are checked.
    const text = all.flatMap((a) => [a.topLine, ...a.items.map((i) => i.line)]).join('\n');
    expect(text).not.toMatch(/[–—]| - |CPL|guarantee|zaroor milenge|sakte hain|sakti hain/i);
  });
});

describe('what changed against last week', () => {
  const one = (c: AdAdviceCampaign, over = {}) => run([c], over).items[0]!;
  const alerts = (...list: AdAdviceCampaign[]) => list.map((c) => one(c).reasons.alert);

  it('names one change per campaign, with the numbers, and never suggests more budget then', () => {
    for (const [alert, c] of Object.entries(TROUBLE)) {
      const advice = run([{ ...c, dailyBudget: 150 }]);
      expect(advice.items).toHaveLength(1);
      expect(advice.items[0]).toMatchObject({ verdict: 'watch', reasons: { alert } });
      expect(advice.items[0]!.line).toContain('Abhi budget na badhayein');
      expect(advice.items[0]!.line + advice.topLine).not.toMatch(/badhana ho|badhakar|jaise chal raha/i);
      expect(advice.topLine).toContain(`"${c.name}"`);
    }
    expect(one(TROUBLE.delivery).line).toContain('Pichhle 3 din mein kul ₹15 kharch hua, jabki 12 Dec se 18 Dec mein roz lagbhag ₹100');
    expect(one(TROUBLE.fatigue).line).toContain('1.2 ki jagah 1.5 baar dikha, 100 baar dikhne par clicks 1 se 0.6 hue');
    expect(one(TROUBLE.conversion).line).toContain('Kharch ₹1,000 se ₹1,500 hua, par 100 clicks par leads 10 se ghatkar 6.7');
    expect(one(TROUBLE.cost).line).toContain('ek lead ₹200 ki pad rahi hai, 12 Dec se 18 Dec mein ₹100 ki thi (100% zyada)');
  });

  it('stays quiet on normal ups and downs', () => {
    const { cost, delivery, fatigue, conversion } = TROUBLE;
    const day = cost.recentDays[0]!;
    expect(
      alerts(
        // 30% dearer three days in a row; two bad days and a normal one.
        { ...cost, recentDays: [day, day, day].map((d) => ({ ...d, spend: 130 * 4, leads: 4 })) },
        { ...cost, recentDays: [day, { ...day, leads: 4 }, day] },
        // The same weekdays were as expensive last week.
        { ...cost, sameDaysBefore: { ...none, spend: 1200, leads: 6 } },
        // Too few leads to compare: last week, or to expect in these 3 days.
        { ...cost, prev7: { ...none, spend: 900, leads: 9 } },
        { ...cost, recentDays: [day, day, day].map((d) => ({ ...d, spend: 200, leads: 1 })) },
        { ...fatigue, prev7: { ...fatigue.prev7, spend: 900, leads: 9 } },
        {
          ...conversion,
          last7: { ...conversion.last7, spend: 650, leads: 4 },
          prev7: { ...conversion.prev7, spend: 500, leads: 5 },
        },
        // Off on the same weekdays last week; budget lowered on purpose.
        { ...delivery, sameDaysBefore: none },
        { ...delivery, dailyBudget: 5 },
        // Seen more often and clicked less, but leads cost the same.
        {
          ...fatigue,
          last7: { ...fatigue.last7, leads: 12 },
          recentDays: [day, day, { ...day, leads: 4 }],
        },
        // Fewer leads per click, but spend went up only 20%.
        {
          ...conversion,
          last7: { ...conversion.last7, spend: 1200, leads: 9 },
          recentDays: [day, day, { ...day, leads: 4 }],
        }
      )
    ).toEqual(Array(11).fill(null));
  });

  it('judges no change while learning, while new, or without a full week before', () => {
    for (const c of Object.values(TROUBLE)) {
      const learning = one({ ...c, learning: ['LEARNING'] });
      expect(learning).toMatchObject({ verdict: 'wait', reasons: { alert: null } });
      expect(learning.line).not.toMatch(/Pichhle 3 din|thak gaye|ghatkar/);
      expect(alerts({ ...c, firstSpendDate: '2026-12-24' }, { ...c, firstSpendDate: '2026-12-13' })).toEqual([null, null]);
    }
  });

  it('says whether an edit came before the jump, only when Meta told us', () => {
    const line = (adSetEdits: (string | null)[]) => one({ ...TROUBLE.cost, adSetEdits }).line;
    expect(line(['2026-12-01', '2026-12-21'])).toContain('21 Dec ke bade badlav');
    expect(line(['2026-12-01'])).toContain('koi bada badlav nahi dikha');
    for (const edits of [[], ['2026-12-01', null], ['2026-12-14']])
      expect(line(edits)).not.toContain('badlav');
    // A fresh edit explains it better than a worn-out ad, and is named for falling conversion too.
    expect(one({ ...TROUBLE.fatigue, adSetEdits: ['2026-12-21'] }).reasons.alert).not.toBe(
      'fatigue'
    );
    const edited = one({ ...TROUBLE.conversion, adSetEdits: ['2026-12-21'] });
    expect(edited.reasons.alert).toBe('conversion');
    expect(edited.line).toContain('21 Dec ke bade badlav');
  });

  it('counts days with spend and no result as expensive', () => {
    const line = one({ ...TROUBLE.cost, recentDays: Array(3).fill({ ...none, spend: 200 }) }).line;
    expect(line).toContain('₹600 kharch par ek bhi lead nahi aayi');
  });

  it('does not warn about dearer sales that bring in as much money', () => {
    const sales = (value: number) =>
      trend(
        'S',
        { spend: 2800, purchases: 20, purchaseValue: 40000 },
        { spend: 2800, purchases: 28, purchaseValue: 28000 },
        { spend: 400, purchases: 2, purchaseValue: value },
        { objective: 'OUTCOME_SALES' }
      );
    expect(alerts(sales(4000), sales(2000))).toEqual([null, 'cost']);
    expect(one(sales(2000)).line).toContain('der se judti hain');
  });

  it('keeps the cheapest campaign as best while warning about it, and sends no budget there', () => {
    const advice = run([TROUBLE.cost, B, campaign('Ok', { spend: 1900, leads: 10 })]);
    expect(verdicts(advice)).toEqual(['watch', 'fix', 'keep']);
    expect(advice).toMatchObject({ best: 'Jump', weakest: B.id });
    expect(advice.items[1]!.line).not.toContain('"Jump"');
    expect(advice.topLine).toContain('"Jump" mein results pichhle hafte se mehnge');
  });

  it('lists warnings first, stopped delivery before the rest', () => {
    const items = run([A, TROUBLE.cost, B, TROUBLE.delivery]).items;
    expect(items.map((i) => i.id)).toEqual(['Stopped', 'Jump', A.id, B.id]);
  });

  it('does not alarm about a planned end, and does not say to wait or fix the ad once delivery stopped', () => {
    expect(one(TROUBLE.delivery).line).toContain(
      'end date aa gayi thi ya ise khud roka gaya hai to theek hai'
    );
    const dear = one({ ...TROUBLE.delivery, last7: { ...none, spend: 1500, leads: 5 } });
    expect(dear).toMatchObject({ verdict: 'watch', reasons: { alert: 'delivery' } });
    expect(dear.line).not.toContain('aur nazar rakhein');
    const topLine = run([
      { ...TROUBLE.delivery, last7: { ...none, spend: 2100, leads: 5 } },
    ]).topLine;
    expect(topLine).toContain('delivery check karein');
    expect(topLine).not.toContain('ko pehle theek karein');
  });

  it('does not present our own limits as a rule of Meta', () => {
    const text = JSON.stringify(run(Object.values(TROUBLE)));
    expect(text).not.toMatch(/\b(30|50)%/);
  });

  it('keeps an older verdict: fix stays fix, little data stays wait unless delivery stopped', () => {
    expect(one(TROUBLE.cost, { targetCpl: 60 })).toMatchObject({ verdict: 'fix', reasons: { alert: 'cost' } });
    expect(one({ ...TROUBLE.cost, last7: { ...none, spend: 500, leads: 2 } })).toMatchObject({ verdict: 'wait', reasons: { alert: null } });
    const stopped = run([{ ...TROUBLE.delivery, last7: { ...none, spend: 90, leads: 0 } }]);
    expect(stopped.items[0]).toMatchObject({ verdict: 'watch', reasons: { alert: 'delivery' } });
    expect(stopped.items[0]!.line).not.toContain('chalne dein');
    expect(stopped.weakest).toBeNull();
  });

  it('works without a target or a lead goal, but gives no verdict then', () => {
    expect(one(TROUBLE.cost, { targetCpl: null })).toMatchObject({ verdict: null, reasons: { alert: 'cost' } });
    expect(one({ ...TROUBLE.delivery, objective: 'OUTCOME_TRAFFIC' })).toMatchObject({ verdict: null, reasons: { alert: 'delivery' } });
    expect(alerts({ ...TROUBLE.cost, objective: 'OUTCOME_TRAFFIC' })).toEqual([null]);
  });
});

describe('learning limited and the breakdown effect', () => {
  it('takes no budget from a learning limited or stopped campaign', () => {
    const limited = run([A, { ...B, learning: ['FAIL', 'FAIL'], adSetEdits: ['2026-12-01', null] }]);
    expect(limited.items[1]!.verdict).toBe('fix');
    expect(limited.items[1]!.line).toContain('hafte mein lagbhag 50 chahiye, yahan 2 ad sets ko milakar 2 mile');
    expect(JSON.stringify(limited)).not.toContain('daalein');
    expect(JSON.stringify(run([A, B]))).toContain('daalein');
    const stopped = run([A, { ...TROUBLE.delivery, last7: { ...none, spend: 2100, leads: 5 } }]);
    expect(stopped.items[0]).toMatchObject({ verdict: 'fix', reasons: { alert: 'delivery' } });
    expect(JSON.stringify(stopped)).not.toContain('daalein');
  });

  it('does not tell a campaign with one ad set to have fewer', () => {
    const line = run([{ ...B, learning: ['FAIL'] }]).items[0]!.line;
    expect(line).toContain('isliye audience badi karke');
    expect(line).not.toContain('ad sets kam');
  });

  it('warns against cutting an ad set by its average only when the campaign shares one budget', () => {
    const line = (over: Partial<AdAdviceCampaign>) => run([A, { ...B, ...over }]).items[1]!.line;
    const two = { adSetEdits: [null, null] };
    expect(line({ ...two, dailyBudget: 200 })).toMatch(/mehnge average ki wajah se band na karein.*sasta mile\.$/);
    expect(line(two)).not.toContain('average');
    expect(line({ dailyBudget: 200 })).not.toContain('average');
    expect(run([{ ...A, ...two, dailyBudget: 200 }]).items[0]!.line).not.toContain('average');
  });
});
