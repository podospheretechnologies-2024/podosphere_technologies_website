import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://example.com' }) }));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));

const db = vi.hoisted(() => ({
  socialPost: { findFirst: vi.fn() },
  user: { findMany: vi.fn().mockResolvedValue([]) },
  socialNotification: { create: vi.fn(), findFirst: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import { notificationService } from './notification.service';

const GROUP = '4eb2de8a-0000-4000-8000-000000000000';
const client = { customerId: 'c1', customerName: 'Example Client', group: GROUP };
const post = {
  content: 'Republic Day sale is live. Flat 20 percent off on every winter jacket this week.',
  // Ten past midnight on 26 January in India.
  publishDate: new Date('2027-01-25T18:40:00Z'),
  customer: { name: 'Example Client' },
  organization: { timeZone: 'Asia/Kolkata' },
};
const LABEL = '"Republic Day sale is live. Flat 20 percent off on every…" (Tue 26 Jan, 12:10 am)';

const last = () => db.socialNotification.create.mock.lastCall![0].data;

beforeEach(() => {
  db.socialPost.findFirst.mockResolvedValue(post);
  db.socialNotification.findFirst.mockResolvedValue(null);
  db.socialNotification.create.mockImplementation(async ({ data }) => ({
    id: 'n',
    createdAt: new Date(),
    ...data,
  }));
});

describe('alerts about a post', () => {
  it.each<[string, () => Promise<unknown>, string]>([
    [
      'an approval',
      () => notificationService.clientDecided('org', { ...client, decision: 'approved' }),
      `Example Client approved ${LABEL}.`,
    ],
    [
      'a change request',
      () =>
        notificationService.clientDecided('org', {
          ...client,
          decision: 'rejected',
          reason: 'New photo',
        }),
      `Example Client asked for a change to ${LABEL}: New photo`,
    ],
    [
      'a review',
      () => notificationService.approvalNeeded('org', 'c1', GROUP, 'CLIENT'),
      `Example Client: ${LABEL} is waiting for the client’s approval.`,
    ],
    [
      'a failure',
      () =>
        notificationService.postFailed('org', {
          customerId: 'c1',
          group: GROUP,
          platform: 'instagram',
          message: 'The picture is too wide.',
        }),
      `Example Client: ${LABEL} was not published on Instagram. The picture is too wide.`,
    ],
    [
      'a held post',
      () => notificationService.publishHeld('org', { ...client, reason: 'not_approved' }),
      `Example Client: ${LABEL} was not published, because the client has not approved it. It is back in internal review.`,
    ],
    [
      'a note',
      () => notificationService.clientNote('org', client),
      `Example Client left a note on ${LABEL}.`,
    ],
  ])('name the post and its day after %s', async (_, send, content) => {
    await send();
    expect(last()).toMatchObject({
      content,
      link: '/dashboard/social/calendar?day=2027-01-26&client=c1',
    });
  });

  it('only look up a post of that client and workspace', async () => {
    await notificationService.clientNote('org', client);
    expect(db.socialPost.findFirst.mock.lastCall![0].where).toMatchObject({
      organizationId: 'org',
      customerId: 'c1',
      group: GROUP,
    });
  });

  it('still go out, without a code, when the post cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.socialPost.findFirst.mockRejectedValue(new Error('database away'));
    await notificationService.approvalNeeded('org', 'c1', GROUP, 'INTERNAL');
    expect(last()).toMatchObject({
      content: 'A post is waiting for internal review.',
      link: '/dashboard/social/calendar?client=c1',
    });
  });
});
