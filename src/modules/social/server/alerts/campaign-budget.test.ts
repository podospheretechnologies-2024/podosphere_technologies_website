import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Bell = { id: string; organizationId: string; type: string; content: string; link: string };
const bells = vi.hoisted(() => ({ rows: [] as Bell[] }));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'http://localhost:4000' }) }));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adEntity: { findMany: vi.fn() },
    adAccount: { findMany: vi.fn() },
    adInsightDaily: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    socialNotification: {
      findFirst: vi.fn(
        async ({ where }: { where: { organizationId: string; content: { startsWith: string } } }) =>
          bells.rows.find(
            (row) =>
              row.organizationId === where.organizationId &&
              row.content.startsWith(where.content.startsWith)
          ) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Omit<Bell, 'id'> }) => {
        const row = { id: `n${bells.rows.length + 1}`, ...data };
        bells.rows.push(row);
        return { ...row, readAt: null, createdAt: new Date() };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Bell> }) =>
        Object.assign(
          bells.rows.find((row) => row.id === where.id)!,
          data
        )
      ),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { alertService } from './alert.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;

/** Campaigns of the ad accounts as [name, budget as Meta sends it, spend]. */
function campaigns(
  rows: [name: string, dailyBudget: string, spend: number][],
  { currency = 'INR', accounts = ['acc'], timezoneName = 'Asia/Kolkata' } = {}
) {
  db.adEntity.findMany.mockResolvedValue(
    accounts.flatMap((adAccountId) =>
      rows.map(([name, dailyBudget]) => ({ name, adAccountId, dailyBudget, externalId: name }))
    )
  );
  db.adAccount.findMany.mockResolvedValue(
    accounts.map((id, index) => ({
      id,
      organizationId: 'org',
      externalId: `act_10${index}`,
      name: 'Shop ads',
      currency,
      timezoneName,
    }))
  );
  db.adInsightDaily.findMany.mockResolvedValue(
    rows.map(([entityId, , spend]) => ({ entityId, spend }))
  );
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));

describe('campaign budget alert', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bells.rows = [];
    vi.useFakeTimers({ toFake: ['Date'] });
    // 27 December, 01:00 in India.
    at('2026-12-26T19:30:00.000Z');
  });
  afterEach(() => vi.useRealTimers());

  it('compares rupees with rupees: a budget of 1,000 alerts at 800', async () => {
    campaigns([['Diwali', '100000', 799]]);
    await alertService.evaluateOverspend();
    expect(bells.rows).toEqual([]);

    campaigns([['Diwali', '100000', 800]]);
    await alertService.evaluateOverspend();
    expect(bells.rows).toEqual([
      {
        id: 'n1',
        organizationId: 'org',
        type: 'budget_80',
        content:
          'Daily campaign budgets in Shop ads (100), 27 Dec 2026: 1 campaign has spent 80% or more of the budget for the day. "Diwali" INR 800 of INR 1,000 (80%).',
        link: '/dashboard/social/ads',
      },
    ]);
  });

  it('reads the budget of a currency without a minor unit as it is', async () => {
    campaigns([['Diwali', '1000', 700]], { currency: 'JPY' });
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(0);
    campaigns([['Diwali', '1000', 800]], { currency: 'JPY' });
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(1);
  });

  it("uses the campaign rows of the ad account's own day", async () => {
    campaigns([['Diwali', '100000', 0]]);
    await alertService.evaluateOverspend();
    expect(db.adInsightDaily.findMany.mock.calls[0][0].where).toEqual({
      adAccountId: 'acc',
      level: 'campaign',
      entityId: { in: ['Diwali'] },
      date: new Date('2026-12-27T00:00:00.000Z'),
    });
  });

  it('puts all campaigns of an account in one alert, highest first, and names five', async () => {
    campaigns([
      ['Low', '100000', 100],
      ['A', '100000', 810],
      ['B', '100000', 990],
      ...['C', 'D', 'E', 'F'].map((name): [string, string, number] => [name, '100000', 800]),
    ]);
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(1);
    expect(bells.rows[0].content).toContain(
      '6 campaigns have spent 80% or more of the budget for the day. "B" INR 990 of INR 1,000 (99%), "A"'
    );
    expect(bells.rows[0].content).toMatch(/, and 1 more\.$/);
    expect(bells.rows[0].content).not.toContain('Low');
  });

  it('gives two accounts with the same name an alert each', async () => {
    campaigns([['Diwali', '100000', 900]], { accounts: ['acc', 'acc2'] });
    await alertService.evaluateOverspend();
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(2);
  });

  it('comes once per day of the account, and a later run of that day updates it', async () => {
    campaigns([['Diwali', '100000', 900]]);
    // 27 December, 23:30 in India.
    at('2026-12-27T18:00:00.000Z');
    await alertService.evaluateOverspend();
    campaigns([
      ['Diwali', '100000', 950],
      ['Sale', '100000', 850],
    ]);
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(1);
    expect(bells.rows[0].content).toContain('2 campaigns have');

    // An hour later it is a new day there, so the next alert comes.
    at('2026-12-27T19:00:00.000Z');
    await alertService.evaluateOverspend();
    expect(bells.rows).toHaveLength(2);
    expect(bells.rows[1].content).toContain('28 Dec 2026');
  });

  it('stays in the app', async () => {
    campaigns([['Diwali', '100000', 900]]);
    await alertService.evaluateOverspend();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});
