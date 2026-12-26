import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'http://localhost:4000' }) }));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adEntity: { findMany: vi.fn() },
    adAccount: { findMany: vi.fn() },
    adInsightDaily: { findFirst: vi.fn() },
    user: { findMany: vi.fn() },
    socialNotification: {
      findFirst: vi.fn(),
      create: vi.fn(async ({ data }: { data: object }) => ({
        id: 'n1',
        readAt: null,
        createdAt: new Date(),
        ...data,
      })),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { alertService } from './alert.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;

function campaign(dailyBudget: string, spend: number, currency = 'INR') {
  db.adEntity.findMany.mockResolvedValue([
    { id: 'e1', name: 'Diwali', adAccountId: 'acc', dailyBudget, externalId: 'c1' },
  ]);
  db.adAccount.findMany.mockResolvedValue([
    { id: 'acc', organizationId: 'org', name: 'Shop ads', currency, timezoneName: 'Asia/Kolkata' },
  ]);
  db.adInsightDaily.findFirst.mockResolvedValue({ spend });
}

describe('campaign budget alert', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    // 27 December, 01:00 in India.
    vi.setSystemTime(new Date('2026-12-26T19:30:00.000Z'));
    db.socialNotification.findFirst.mockResolvedValue(null);
  });
  afterEach(() => vi.useRealTimers());

  it('compares rupees with rupees: a budget of 1,000 alerts at 800', async () => {
    campaign('100000', 799);
    await alertService.evaluateOverspend();
    expect(db.socialNotification.create).not.toHaveBeenCalled();

    campaign('100000', 800);
    await alertService.evaluateOverspend();
    expect(db.socialNotification.create.mock.calls[0][0].data).toEqual({
      organizationId: 'org',
      type: 'budget_80',
      content:
        'Campaign "Diwali" in Shop ads has spent INR 800 today (80% of its daily budget of INR 1,000).',
      link: '/dashboard/social/ads',
    });
  });

  it('reads the budget of a currency without a minor unit as it is', async () => {
    campaign('1000', 700, 'JPY');
    await alertService.evaluateOverspend();
    expect(db.socialNotification.create).not.toHaveBeenCalled();
    campaign('1000', 800, 'JPY');
    await alertService.evaluateOverspend();
    expect(db.socialNotification.create).toHaveBeenCalledTimes(1);
  });

  it("uses the campaign row of the ad account's own day", async () => {
    campaign('100000', 0);
    await alertService.evaluateOverspend();
    expect(db.adInsightDaily.findFirst.mock.calls[0][0].where).toEqual({
      adAccountId: 'acc',
      level: 'campaign',
      entityId: 'c1',
      date: new Date('2026-12-27T00:00:00.000Z'),
    });
  });

  it('stays in the app and comes once a day per campaign', async () => {
    campaign('100000', 900);
    await alertService.evaluateOverspend();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(db.socialNotification.findFirst.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
      type: 'budget_80',
      createdAt: { gte: new Date('2026-12-25T19:30:00.000Z') },
      content: { startsWith: 'Campaign "Diwali" in Shop ads' },
    });

    db.socialNotification.findFirst.mockResolvedValue({ id: 'n1' });
    await alertService.evaluateOverspend();
    expect(db.socialNotification.create).toHaveBeenCalledTimes(1);
  });
});
