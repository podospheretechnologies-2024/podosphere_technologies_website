import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../growth/growth.service', () => ({ getSettings: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adAccount: { findMany: vi.fn() },
    adEntity: { findMany: vi.fn() },
    adInsightDaily: { findMany: vi.fn(), groupBy: vi.fn() },
    socialSyncState: { findMany: vi.fn() },
    socialSavedAnswer: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { getSettings } from '../growth/growth.service';
import { adAdviceContext, getAdAdvice } from './ad-advice.service';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const settings = getSettings as unknown as Mock;

const NOW = new Date('2026-12-26T06:30:00Z');
const GC = {
  scope: { organizationId: 'org-a', customerIds: ['client-a'] },
  organizationId: 'org-a',
  customerId: 'client-a',
  customerName: 'Client A',
};
const dec = (n: number) => ({ toNumber: () => n });

const account = (id = 'acc') => ({ id, name: `Account ${id}`, currency: 'INR', timezoneName: 'Asia/Kolkata' });
const entity = (externalId: string, over: Record<string, unknown> = {}) => ({
  adAccountId: 'acc',
  level: 'campaign',
  externalId,
  parentId: null,
  name: `Campaign ${externalId}`,
  status: 'ACTIVE',
  objective: 'OUTCOME_LEADS',
  dailyBudget: null,
  learningStatus: null,
  learningSince: null,
  updatedAt: NOW,
  ...over,
});
const adSet = (id: string, parentId: string, learningStatus: string | null, over = {}) =>
  entity(id, { level: 'adset', parentId, learningStatus, ...over });
const insight = (entityId: string, day: string, spend: number, leads: number) => ({
  adAccountId: 'acc',
  entityId,
  date: new Date(`${day}T00:00:00Z`),
  fetchedAt: new Date('2026-12-01T00:00:00Z'),
  spend: dec(spend),
  leads,
  purchases: 0,
  purchaseValue: dec(0),
  clicks: 10,
  impressions: BigInt(1000),
  frequency: dec(1.2),
});

/** When Meta was last asked for all numbers of these accounts. */
const readAt = (at: Date | null, ...accounts: string[]) =>
  db.socialSyncState!.findMany!.mockResolvedValue(
    (accounts.length ? accounts : ['acc']).map((adAccountId) => ({ adAccountId, lastSuccessAt: at, backfillDoneAt: at }))
  );

function given(input: { entities: unknown[]; daily: unknown[]; first?: Record<string, string>; readAt?: Date | null }) {
  db.adEntity!.findMany!.mockResolvedValue(input.entities);
  db.adInsightDaily!.findMany!.mockResolvedValue(input.daily);
  db.adInsightDaily!.groupBy!.mockResolvedValue(
    Object.entries(input.first ?? {}).map(([entityId, d]) => ({ entityId, _min: { date: new Date(`${d}T00:00:00Z`) } }))
  );
  readAt(input.readAt === undefined ? NOW : input.readAt);
}

const three = {
  entities: [entity('a', { dailyBudget: dec(20000) }), entity('b'), entity('c')],
  daily: [
    // First and last week day that counts; steady, so no change against the week before.
    insight('a', '2026-12-19', 577, 5),
    insight('a', '2026-12-24', 500, 5),
    insight('b', '2026-12-20', 842, 2),
    insight('c', '2026-12-25', 225, 0),
    // Outside the 7 full days: today, and the week before.
    insight('a', '2026-12-26', 5000, 0),
    insight('a', '2026-12-18', 500, 5),
  ],
  first: { a: '2026-12-01', b: '2026-12-01', c: '2026-12-24' },
};

describe('ad advice service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settings.mockResolvedValue({ adAdviceEnabled: true, targetCpl: null, targetRoas: 10 });
    db.adAccount!.findMany!.mockResolvedValue([account()]);
  });

  it('returns nothing and reads no ad data when the switch is off', async () => {
    settings.mockResolvedValue({ adAdviceEnabled: false, targetCpl: 200, targetRoas: 10 });
    expect(await getAdAdvice(GC, NOW)).toEqual({ enabled: false, targetNote: null, accounts: [] });
    expect(await adAdviceContext(GC)).toBeNull();
    expect(db.adAccount!.findMany).not.toHaveBeenCalled();
  });

  it('judges the last 7 full days with the desk default target, budget in rupees', async () => {
    given(three);
    const result = await getAdAdvice(GC, NOW);
    const advice = result.accounts[0]!.advice!;
    expect(advice.items.map((i) => i.verdict)).toEqual(['scale', 'fix', 'wait']);
    expect(advice.items[0]!.reasons).toMatchObject({ spend: 1077, results: 10, dailyBudget: 200, previousCostPerResult: 100 });
    expect(result.targetNote).toContain('₹200');
    expect(result.accounts[0]!.fetchedAt).toBe(NOW.toISOString());
  });

  it('waits for the campaign whose active ad set is learning; paused or deleted ad sets do not count', async () => {
    const old = new Date(NOW.getTime() - 3 * 86_400_000);
    given({
      ...three,
      entities: [
        ...three.entities,
        adSet('b1', 'b', 'LEARNING'),
        adSet('a1', 'a', 'LEARNING', { status: 'PAUSED' }),
        adSet('a2', 'a', 'LEARNING', { updatedAt: old }),
        adSet('a3', 'a', 'SUCCESS'),
      ],
    });
    const items = (await getAdAdvice(GC, NOW)).accounts[0]!.advice!.items;
    expect(items.map((i) => i.verdict)).toEqual(['scale', 'wait', 'wait']);
  });

  it('compares the last 3 full days with last week and knows the last edit, in account time', async () => {
    const days = (from: number, to: number, spend: number, leads: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => insight('a', `2026-12-${from + i}`, spend, leads));
    given({
      ...three,
      entities: [
        entity('a'),
        adSet('a1', 'a', 'SUCCESS', { learningSince: new Date('2026-12-20T20:00:00Z') }),
      ],
      daily: [
        ...days(12, 18, 400, 4),
        ...days(19, 22, 400, 4),
        ...days(23, 25, 400, 2),
        ...days(26, 26, 0, 0),
      ],
    });
    const item = (await getAdAdvice(GC, NOW)).accounts[0]!.advice!.items[0]!;
    expect(item).toMatchObject({ verdict: 'watch', reasons: { alert: 'cost', previousCostPerResult: 100 } });
    expect(item.line).toContain('ek lead ₹200 ki pad rahi hai');
    expect(item.line).toContain('21 Dec ke bade badlav');
  });

  it('warns when a campaign spent nothing on the last 3 full days', async () => {
    given({
      ...three,
      entities: [entity('b'), entity('a')],
      daily: [
        insight('a', '2026-12-19', 1077, 10),
        insight('a', '2026-12-18', 500, 5),
        insight('b', '2026-12-20', 842, 2),
      ],
    });
    const items = (await getAdAdvice(GC, NOW)).accounts[0]!.advice!.items;
    // Listed first, whatever the order in the database.
    expect(items.map((i) => [i.id, i.verdict, i.reasons.alert])).toEqual([
      ['a', 'watch', 'delivery'],
      ['b', 'fix', null],
    ]);
  });

  it('never raises the budget of a campaign that stopped, right after midnight too', async () => {
    // 00:30 in India. The hourly read asked for today and yesterday; this campaign has no row there.
    const night = new Date('2026-12-25T19:00:00Z');
    const daily = [insight('a', '2026-12-19', 1077, 10), insight('a', '2026-12-18', 500, 5)];
    const yesterday = daily.map((row) => ({ ...row, fetchedAt: new Date('2026-12-25T04:30:00Z') }));
    given({ ...three, entities: [entity('a', { updatedAt: night })], daily: yesterday, readAt: night });
    const item = (await getAdAdvice(GC, night)).accounts[0]!.advice!.items[0]!;
    expect(item).toMatchObject({ verdict: 'watch', reasons: { alert: 'delivery' } });
  });

  it('does not take days that were never read for days without spend', async () => {
    const daily = [insight('a', '2026-12-19', 1077, 10), insight('a', '2026-12-18', 500, 5)];
    given({ ...three, entities: [entity('a')], daily, readAt: new Date('2026-12-24T20:00:00Z') });
    const { advice } = (await getAdAdvice(GC, NOW)).accounts[0]!;
    // Read on the 25th in India: the 25th and 26th stay out.
    expect(advice!.period.to).toBe('2026-12-24');
  });

  it('leaves out an ACTIVE campaign whose ad sets or ads were all turned off, not one with refused ads', async () => {
    const stopped = [insight('a', '2026-12-19', 1077, 10), insight('a', '2026-12-18', 500, 5)];
    const ad = (parentId: string, status: string, over = {}) =>
      entity(`ad-${parentId}`, { level: 'ad', parentId, status, ...over });
    const shown = async (...children: unknown[]) => {
      given({ ...three, entities: [entity('a'), ...children], daily: stopped });
      return (
        (await getAdAdvice(GC, NOW)).accounts[0]?.advice?.items.map((i) => i.reasons.alert) ?? []
      );
    };
    const old = { updatedAt: new Date(NOW.getTime() - 3 * 86_400_000) };
    expect(await shown(adSet('a1', 'a', null, { status: 'PAUSED' }))).toEqual([]);
    expect(await shown(adSet('a1', 'a', 'SUCCESS'), ad('a1', 'PAUSED'))).toEqual([]);
    expect(await shown(adSet('a1', 'a', 'SUCCESS'), ad('a1', 'DISAPPROVED'))).toEqual(['delivery']);
    expect(
      await shown(adSet('a1', 'a', 'SUCCESS'), adSet('a2', 'a', null, { status: 'PAUSED' }))
    ).toEqual(['delivery']);
    // Ad states that stopped syncing say nothing about today.
    expect(await shown(adSet('a1', 'a', 'SUCCESS'), ad('a1', 'PAUSED', old))).toEqual(['delivery']);
  });

  it('leaves out paused campaigns and ones deleted in Meta', async () => {
    given({
      ...three,
      entities: [entity('a'), entity('b', { status: 'PAUSED' }), entity('c', { updatedAt: new Date('2026-12-20T00:00:00Z') })],
    });
    expect((await getAdAdvice(GC, NOW)).accounts[0]!.advice!.items.map((i) => i.id)).toEqual(['a']);
  });

  it('says so instead of advising when the data is over 2 days old or missing', async () => {
    given({ ...three, readAt: new Date('2026-12-23T06:00:00Z') });
    expect((await getAdAdvice(GC, NOW)).accounts[0]).toMatchObject({ advice: null, message: expect.stringContaining('23 Dec ke baad') });
    given({ ...three, daily: [], readAt: null });
    expect((await getAdAdvice(GC, NOW)).accounts[0]).toMatchObject({ advice: null, fetchedAt: null });
  });

  it('advises an account whose 90 days Meta never gave, but not on numbers of days ago', async () => {
    const newest = (newestAt: Date | null) =>
      db.socialSavedAnswer!.findMany!.mockResolvedValueOnce(
        newestAt ? [{ accountId: 'acc', payload: { from: '2026-11-27', newestAt: newestAt.toISOString() } }] : []
      );
    const result = async () => (await getAdAdvice(GC, NOW)).accounts[0]!;
    const old = new Date('2026-12-22T06:00:00Z');
    // Rows of an hour ago, as the last version left them.
    const hourAgo = new Date(NOW.getTime() - 3_600_000);
    given({ ...three, daily: three.daily.map((row) => ({ ...row, fetchedAt: hourAgo })), readAt: null });
    expect(await result()).toMatchObject({ message: null, fetchedAt: hourAgo.toISOString() });
    // Read an hour ago, and no campaign was shown since the 20th.
    const daily = three.daily.map((row) => ({ ...row, fetchedAt: old }));
    given({ ...three, daily, readAt: null });
    newest(hourAgo);
    expect(await result()).toMatchObject({ message: null, fetchedAt: hourAgo.toISOString() });
    newest(old);
    expect(await result()).toMatchObject({ advice: null, message: expect.stringContaining('22 Dec ke baad') });
  });

  it('ends the period at the last full day that was fetched', async () => {
    // Fetched midday on the 25th: the 25th is partial, so it stays out.
    given({ ...three, readAt: new Date('2026-12-25T06:30:00Z') });
    const advice = (await getAdAdvice(GC, NOW)).accounts[0]!.advice!;
    expect(advice.period).toEqual({ from: '2026-12-18', to: '2026-12-24' });
    expect(advice.items.find((i) => i.id === 'a')!.reasons).toMatchObject({ spend: 1577, results: 15 });
  });

  it('does not advise on campaign states that stopped syncing', async () => {
    const old = new Date('2026-12-22T06:00:00Z');
    given({ ...three, entities: three.entities.map((e) => ({ ...e, updatedAt: old })) });
    expect((await getAdAdvice(GC, NOW)).accounts[0]).toMatchObject({ advice: null, message: expect.stringContaining('22 Dec ke baad') });
  });

  it('keeps a learning state when only the ad sets stopped syncing', async () => {
    const old = new Date(NOW.getTime() - 3 * 86_400_000);
    given({ ...three, entities: [...three.entities, adSet('b1', 'b', 'LEARNING', { updatedAt: old })] });
    expect((await getAdAdvice(GC, NOW)).accounts[0]!.advice!.items[1]!.verdict).toBe('wait');
  });

  it('does not use the rupee default target for another currency', async () => {
    db.adAccount!.findMany!.mockResolvedValue([{ ...account(), currency: 'USD' }]);
    given(three);
    const result = await getAdAdvice(GC, NOW);
    expect(result.accounts[0]!.advice!.items.map((i) => i.verdict)).toEqual([null, null, 'wait']);
    expect(result.targetNote).toBeNull();
  });

  it('never moves budget from one ad account to another', async () => {
    db.adAccount!.findMany!.mockResolvedValue([account(), account('acc2')]);
    given({ ...three, entities: [entity('a'), entity('b', { adAccountId: 'acc2' })] });
    db.adInsightDaily!.groupBy!.mockResolvedValue([]);
    readAt(NOW, 'acc', 'acc2');
    const [first, second] = (await getAdAdvice(GC, NOW)).accounts;
    expect(first!.advice!.items.map((i) => i.verdict)).toEqual(['scale']);
    expect(second!.advice!.items.map((i) => i.verdict)).toEqual(['fix']);
    expect(JSON.stringify(second!.advice)).not.toContain('Campaign a');
  });

  it('reads only this organization and client, never the agency account', async () => {
    given(three);
    await getAdAdvice(GC, NOW);
    expect(settings).toHaveBeenCalledWith('org-a', 'client-a');
    expect(db.adAccount!.findMany!.mock.calls[0]![0].where).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      isAgencyAccount: false,
      status: 1,
    });
    expect(db.socialSavedAnswer!.findMany!.mock.calls[0]![0].where.accountId).toEqual({ in: ['acc'] });
    const reads = [db.adEntity!.findMany!, db.adInsightDaily!.findMany!, db.adInsightDaily!.groupBy!, db.socialSyncState!.findMany!].flatMap((m) => m.mock.calls);
    expect(reads).toHaveLength(4);
    for (const [args] of reads) expect(args.where.adAccountId).toEqual({ in: ['acc'] });
  });

  it('tells the AI not to argue with a wait', async () => {
    given({ ...three, first: { a: '2026-12-01', b: '2026-12-01', c: '2026-12-24' } });
    vi.useFakeTimers({ now: NOW });
    const context = await adAdviceContext(GC);
    vi.useRealTimers();
    expect(context!.note).toContain('Do not contradict a "wait"');
    expect(JSON.stringify(context)).toContain('"verdict":"wait"');
  });
});

describe('ad advice can only read', () => {
  const src = resolve(__dirname, '../../../..');
  const find = (base: string) => [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((p) => /\.tsx?$/.test(p) && existsSync(p));

  /** Every app file reachable through value imports (type-only imports vanish at build time). */
  function reachable(entry: string, seen = new Set<string>()): Set<string> {
    if (seen.has(entry)) return seen;
    seen.add(entry);
    const code = readFileSync(entry, 'utf8');
    for (const [, spec] of code.matchAll(/(?:^import(?! type)[^;]*?from|^import|\bimport\()\s*'([^']+)'/gm)) {
      const base = spec!.startsWith('@/') ? join(src, spec!.slice(2)) : spec!.startsWith('.') ? resolve(dirname(entry), spec!) : null;
      const file = base && find(base);
      if (file && !file.includes('/generated/')) reachable(file, seen);
    }
    return seen;
  }

  it('imports no Graph write function, directly or through another file', () => {
    const files = [...reachable(join(__dirname, 'ad-advice.ts')), ...reachable(join(__dirname, 'ad-advice.service.ts'))];
    expect(files.length).toBeGreaterThan(4);
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/\bgraph(Post|Delete)\b|[./]\/ads\.service'/);
  });

  it('writes nothing to the database itself', () => {
    for (const name of ['ad-advice.ts', 'ad-advice.service.ts']) {
      expect(readFileSync(join(__dirname, name), 'utf8')).not.toMatch(/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\bfetch\(/);
    }
  });
});
