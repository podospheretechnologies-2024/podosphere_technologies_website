import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({
  socialInboxThread: { findMany: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
  socialCustomer: { findMany: vi.fn() },
  organization: { findMany: vi.fn() },
  socialChatAssignSettings: { findUnique: vi.fn(async () => null) },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: vi.fn() },
}));

import { alertService } from '../alerts/alert.service';
import { notificationService } from '../notifications/notification.service';
import { deleteOldWebsiteChats } from './website-cleanup';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('deleteOldWebsiteChats', () => {
  it('deletes only website chats that were quiet for 180 days, in batches', async () => {
    const ids = Array.from({ length: 500 }, (_, index) => ({ id: `t-${index}` }));
    db.socialInboxThread.findMany.mockResolvedValueOnce(ids).mockResolvedValueOnce([{ id: 'x' }]);
    db.socialInboxThread.deleteMany.mockImplementation(async ({ where }) => ({
      count: where.id.in.length,
    }));
    const now = new Date('2026-12-26T10:00:00Z');
    expect(await deleteOldWebsiteChats(now)).toEqual({ deleted: 501 });
    const old = {
      platform: 'website',
      lastMessageAt: { lt: new Date('2026-06-29T10:00:00Z') },
    };
    expect(db.socialInboxThread.findMany.mock.calls[0][0]).toMatchObject({ where: old, take: 500 });
    // A visitor who writes in between keeps the chat.
    expect(db.socialInboxThread.deleteMany.mock.calls[1][0].where).toEqual({
      id: { in: ['x'] },
      ...old,
    });
  });
});

describe('the overdue alert', () => {
  it('names an Instagram person, never a website visitor', async () => {
    const thread = {
      id: 't-1',
      organizationId: 'org-1',
      contactName: 'Asha',
      platform: 'instagram',
      customerId: 'client-1',
      slaDueAt: new Date('2026-12-27T07:40:02.334Z'),
    };
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'client-1', name: 'Example Client' }]);
    db.organization.findMany.mockResolvedValue([{ id: 'org-1', timeZone: 'Asia/Kolkata' }]);
    db.socialInboxThread.findMany.mockResolvedValue([thread, { ...thread, platform: 'website' }]);
    await alertService.evaluateSlaBreaches();
    const texts = vi.mocked(notificationService.create).mock.calls.map(([alert]) => alert.content);
    expect(texts[0]).toBe(
      'Example Client: the reply to Asha on Instagram is late. It was due Sun 27 Dec, 1:10 pm.'
    );
    expect(texts[1]).toBe('A website visitor has waited too long for an answer.');
  });
});
