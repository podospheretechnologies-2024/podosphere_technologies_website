import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => {
  const table = () => ({ findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() });
  return {
    prisma: {
      user: table(),
      socialInboxThread: table(),
      whatsAppConversation: table(),
      socialLead: table(),
      socialChatAssignSettings: table(),
    },
  };
});
vi.mock('./assign-engine', () => ({ assignNew: vi.fn() }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: vi.fn() },
}));

import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../notifications/notification.service';
import { assignNew } from './assign-engine';
import { freeLostAfterMove, releaseMember } from './assign-release';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const create = vi.mocked(notificationService.create);
const now = new Date();
const free = { assigneeId: null, assignedAt: null };

/** First the question who has them, then the rows. */
function rows(table: string, list: object[]) {
  db[table]!.findMany!.mockImplementation(async ({ distinct, where }) => {
    if (distinct) return list.length > 0 ? [{ assigneeId: 'asha' }] : [];
    return where.assigneeId.in.length > 0 ? list : [];
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  rows('socialInboxThread', [
    { id: 't1', kind: 'dm', status: 'open', lastMessageAt: now },
    { id: 't2', kind: 'dm', status: 'closed', lastMessageAt: now },
  ]);
  rows('whatsAppConversation', []);
  rows('socialLead', [{ id: 'l1', createdAt: now }]);
  db.user!.findMany!.mockResolvedValue([]);
  db.socialChatAssignSettings!.findMany!.mockResolvedValue([
    { customerId: 'c1', autoAssign: true, customer: { name: 'Shop' } },
  ]);
  vi.mocked(assignNew).mockResolvedValue({ result: 'assigned', assigneeId: 'ben' } as never);
});

describe('someone leaves a client', () => {
  it('what they had goes to others, and owners and admins hear how much', async () => {
    await releaseMember('org', 'asha');
    for (const table of ['socialInboxThread', 'socialLead']) {
      expect(db[table]!.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ customerId: 'c1', assigneeId: { in: ['asha'] } }),
        data: free,
      });
    }
    // Won and lost leads keep who had them.
    expect(db.socialLead!.updateMany!.mock.calls[0]![0].where.stage).toEqual({
      notIn: ['won', 'lost'],
    });
    expect(vi.mocked(assignNew).mock.calls.map(([{ id }]) => id)).toEqual(['t1', 'l1']);
    expect(create.mock.calls.map(([alert]) => alert)).toMatchObject([
      { recipientUserId: 'ben', content: expect.stringContaining('you got 2 chats or leads') },
      { adminOnly: true, content: expect.stringContaining('1 has nobody now') },
    ]);
  });

  it('nobody loses a thing while they may still open it', async () => {
    db.user!.findMany!.mockResolvedValue([
      { id: 'asha', role: 'MEMBER', clientMemberships: [{ permissions: ['inbox', 'leads'] }] },
    ]);
    await releaseMember('org', 'asha');
    expect(db.socialInboxThread!.updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(assignNew).not.toHaveBeenCalled();
  });

  it('clients without the switches are left alone', async () => {
    db.socialChatAssignSettings!.findMany!.mockResolvedValue([]);
    await releaseMember('org', 'asha');
    expect(db.socialInboxThread!.findMany).not.toHaveBeenCalled();
    expect(db.socialChatAssignSettings!.findMany!.mock.calls[0]![0].where).toEqual({
      organizationId: 'org',
      OR: [{ autoAssign: true }, { ownOnly: true }],
    });
  });

  it('a mistake does not stop the change of rights', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.socialChatAssignSettings!.findMany!.mockRejectedValue(new Error('gone'));
    await expect(releaseMember('org', 'asha')).resolves.toBeUndefined();
  });
});

describe('a channel moves to another client', () => {
  it('frees what people without that client had, only with a switch on', async () => {
    db.socialChatAssignSettings!.findFirst!.mockResolvedValue(null);
    await freeLostAfterMove(prisma, 'org', 'c2');
    expect(db.socialInboxThread!.updateMany).not.toHaveBeenCalled();

    db.socialChatAssignSettings!.findFirst!.mockResolvedValue({ id: 's' });
    await freeLostAfterMove(prisma, 'org', 'c2');
    expect(db.socialInboxThread!.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ customerId: 'c2', assigneeId: { in: ['asha'] } }),
      data: free,
    });
    expect(assignNew).not.toHaveBeenCalled();
  });
});
