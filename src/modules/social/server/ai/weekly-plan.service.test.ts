import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../analytics/analytics.service', () => ({
  analyticsService: { bestTimes: vi.fn().mockResolvedValue({ suggested: [] }) },
}));
vi.mock('../approvals/approval.service', () => ({ approvalService: { submitToClient: vi.fn() } }));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { planReady: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn() } }));
vi.mock('../tags/tag.repository', () => ({
  tagRepository: { findByName: vi.fn().mockResolvedValue({ id: 'tag-1' }), create: vi.fn() },
}));
vi.mock('./ai.service', () => ({ aiService: { status: vi.fn(), generateImage: vi.fn() } }));
vi.mock('./ai-settings.service', () => ({
  aiSettingsService: { isTextConfigured: vi.fn().mockResolvedValue(true) },
}));
vi.mock('./claude.client', () => ({ askClaude: vi.fn() }));
vi.mock('./brand-kit.service', () => ({
  brandKitService: { get: vi.fn().mockResolvedValue({}) },
}));
vi.mock('./weekly-plan.queue', () => ({
  AI_WEEKLY_PLAN_JOB: { generate: 'generate', sweep: 'sweep' },
  getWeeklyPlanQueue: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(1),
    groupBy: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  });
  return {
    prisma: {
      organization: model(),
      clientApprover: model(),
      socialCustomer: model(),
      socialIntegration: model(),
      socialPost: model(),
      socialExternalPost: model(),
      socialInsightDaily: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { approvalService } from '../approvals/approval.service';
import { notificationService } from '../notifications/notification.service';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { postService } from '../posts/post.service';
import { aiService } from './ai.service';
import { askClaude } from './claude.client';
import { getWeeklyPlanQueue } from './weekly-plan.queue';
import { weeklyPlanService } from './weekly-plan.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;

const JOB = { organizationId: 'org-a', customerId: 'client-a' };

function client(switches: { autoSendToClient?: boolean; autoPlanImages?: boolean } = {}) {
  db.socialCustomer.findFirst.mockResolvedValueOnce({
    id: 'client-a',
    name: 'Client A',
    autoSendToClient: false,
    autoPlanImages: false,
    ...switches,
  });
  db.socialIntegration.findMany.mockResolvedValueOnce([
    { id: 'fb', name: 'Page', providerIdentifier: 'facebook' },
    { id: 'ig', name: 'Insta', providerIdentifier: 'instagram' },
  ]);
  mocked(askClaude).mockResolvedValueOnce({
    posts: [
      { dayOffset: 0, content: 'One', platformHint: 'facebook' },
      { dayOffset: 1, content: 'Two', platformHint: 'instagram', mediaBrief: 'A cup of tea' },
      { dayOffset: 2, content: 'Three', platformHint: 'facebook' },
    ],
  });
}

describe('weekly plan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let created = 0;
    mocked(postService.create).mockImplementation(async () => ({
      group: `group-${(created += 1)}`,
    }));
    mocked(aiService.status).mockResolvedValue({ configured: true, imageConfigured: true });
  });

  it('does not plan the same client and week twice', async () => {
    db.socialPost.findFirst.mockResolvedValueOnce({ id: 'post-1' });
    const result = await weeklyPlanService.generateForClient(JOB);
    expect(result).toMatchObject({ created: 0, skipped: true });
    expect(askClaude).not.toHaveBeenCalled();
    expect(db.socialPost.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: 'org-a', customerId: 'client-a', deletedAt: null },
    });
  });

  it('tells the button why nothing was queued', async () => {
    db.socialPost.findFirst.mockResolvedValueOnce({ id: 'post-1' });
    const result = await weeklyPlanService.enqueueForScope({
      organizationId: 'org-a',
      customerIds: ['client-a'],
    });
    expect(result).toMatchObject({ queued: 0, skipped: true });
    expect('reason' in result && result.reason).toContain('already has a plan');
    expect(getWeeklyPlanQueue).not.toHaveBeenCalled();
  });

  it('keeps everything in internal review by default', async () => {
    client();
    const result = await weeklyPlanService.generateForClient(JOB);
    expect(result).toMatchObject({ created: 3, needMedia: 1, sentToClient: 0 });
    expect(approvalService.submitToClient).not.toHaveBeenCalled();
    expect(portalApprovalAlertService.notifyClientApprovalNeeded).not.toHaveBeenCalled();
    expect(aiService.generateImage).not.toHaveBeenCalled();
    expect(notificationService.planReady).toHaveBeenCalledWith('org-a', {
      customerName: 'Client A',
      created: 3,
      needMedia: 1,
      sentToClient: 0,
    });
  });

  it('sends only publishable posts to the client, with one alert', async () => {
    client({ autoSendToClient: true });
    const result = await weeklyPlanService.generateForClient(JOB);
    expect(result).toMatchObject({ created: 3, needMedia: 1, sentToClient: 2 });
    expect(mocked(approvalService.submitToClient).mock.calls.map((call) => call[2])).toEqual([
      'group-1',
      'group-3',
    ]);
    expect(portalApprovalAlertService.notifyClientApprovalNeeded).toHaveBeenCalledTimes(1);
  });

  it('attaches an AI image when that is switched on', async () => {
    client({ autoPlanImages: true });
    mocked(aiService.generateImage).mockResolvedValueOnce([{ id: 'media-1' }]);
    const result = await weeklyPlanService.generateForClient(JOB);
    expect(result).toMatchObject({ created: 3, needMedia: 0 });
    expect(aiService.generateImage).toHaveBeenCalledTimes(1);
    expect(mocked(postService.create).mock.calls[1]?.[1]).toMatchObject({
      posts: [{ integrationId: 'ig', values: [{ mediaIds: ['media-1'] }] }],
    });
  });

  it('leaves the draft without media when the image fails', async () => {
    client({ autoPlanImages: true });
    mocked(aiService.generateImage).mockRejectedValueOnce(new Error('budget'));
    const result = await weeklyPlanService.generateForClient(JOB);
    expect(result).toMatchObject({ created: 3, needMedia: 1 });
  });
});
