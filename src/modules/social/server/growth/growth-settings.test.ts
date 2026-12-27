import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../google-ads/google-ads.service', () => ({ googleAdsService: {} }));
vi.mock('./shopify.service', () => ({ shopifyService: {} }));
vi.mock('./tasks.service', () => ({ TASK_AREAS: ['ads'], TASK_PRIORITIES: ['med'] }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialGrowthSettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ contentSheetUrl: 'https://docs.google.com/spreadsheets/d/x' }),
      upsert: vi.fn(),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { contentSheetLinkSchema } from './growth.schema';
import { updateSettings } from './growth.service';

const GC = {
  scope: { organizationId: 'org', customerIds: ['client-a'] },
  organizationId: 'org',
  customerId: 'client-a',
  customerName: 'Client A',
};

describe('growth settings', () => {
  it('saving the goals does not unlink the content sheet', async () => {
    const upsert = prisma.socialGrowthSettings.upsert as unknown as ReturnType<typeof vi.fn>;
    await updateSettings(GC, { targetRoas: 5, contentSheetUrl: undefined });
    expect(upsert.mock.calls[0][0].update.contentSheetUrl).toBe(
      'https://docs.google.com/spreadsheets/d/x'
    );
    await updateSettings(GC, { contentSheetUrl: null });
    expect(upsert.mock.calls[1][0].update.contentSheetUrl).toBeNull();
  });

  it('ad suggestions are off until switched on', async () => {
    const upsert = prisma.socialGrowthSettings.upsert as unknown as ReturnType<typeof vi.fn>;
    await updateSettings(GC, { targetRoas: 5 });
    expect(upsert.mock.lastCall![0].create.adAdviceEnabled).toBe(false);
    await updateSettings(GC, { adAdviceEnabled: true });
    expect(upsert.mock.lastCall![0].update.adAdviceEnabled).toBe(true);
  });

  it('accepts the brand or the switch without the link, and refuses an empty change', () => {
    expect(contentSheetLinkSchema.parse({ autoDrafts: true })).toEqual({ autoDrafts: true });
    expect(contentSheetLinkSchema.parse({ link: null })).toEqual({ link: null });
    expect(contentSheetLinkSchema.safeParse({}).success).toBe(false);
  });
});
