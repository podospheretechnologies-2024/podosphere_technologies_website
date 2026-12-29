import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../inbox/inbox.service', () => ({
  inboxService: {
    reply: vi.fn().mockResolvedValue({
      id: 'thread-a',
      platform: 'instagram',
      kind: 'dm',
      contactName: 'Alex',
      lastPreview: 'Thanks',
      lastMessageAt: '2026-11-17T10:00:00.000Z',
      firstResponseAt: '2026-11-17T10:00:00.000Z',
      hiddenAt: null,
      message: {
        id: 'msg-out',
        direction: 'outbound',
        body: 'Thanks',
        createdAt: '2026-11-17T10:00:00.000Z',
      },
    }),
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }),
    count: vi.fn().mockResolvedValue(0),
  });
  return {
    prisma: {
      socialIntegration: model(),
      socialInboxThread: model(),
      clientApprover: model(),
      organization: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { inboxService } from '../inbox/inbox.service';
import { portalInboxService } from './portal-inbox.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';
const CLIENT_B = 'client-b';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

const sessionA = {
  approverId: 'apr-a',
  organizationId: ORG,
  customerId: CLIENT_A,
  mustChangePassword: false,
};

describe('portal inbox tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists threads only for session org + client (direct or channel join)', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([{ internalId: 'page-a' }]);
    await portalInboxService.listThreads({ organizationId: ORG, customerId: CLIENT_A });

    expect(whereOf(db.socialIntegration.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      deletedAt: null,
    });
    expect(whereOf(db.socialInboxThread.findMany)).toEqual({
      organizationId: ORG,
      hiddenAt: null,
      OR: [{ customerId: CLIENT_A }, { channelInternalId: { in: ['page-a'] }, customerId: null }],
    });
  });

  it("shows a client's website chats to that client only, by the client on the chat", async () => {
    // A website is not a connected account, so its chats never match through the channel join.
    const chats = [
      { id: 'thread-a', customerId: CLIENT_A, channelInternalId: 'website-a' },
      { id: 'thread-b', customerId: CLIENT_B, channelInternalId: 'website-b' },
    ].map((row) => ({
      ...row,
      platform: 'website',
      kind: 'dm',
      contactName: 'Website visitor 1A2B',
      lastPreview: 'Hello',
      lastMessageAt: new Date(),
      messages: [],
    }));
    type Where = {
      OR: { customerId: string | null; channelInternalId?: { in: string[] } }[];
    };
    db.socialInboxThread.findMany.mockImplementation(async ({ where }: { where: Where }) =>
      chats.filter((chat) =>
        where.OR.some(
          (or) =>
            or.customerId === chat.customerId &&
            (!or.channelInternalId || or.channelInternalId.in.includes(chat.channelInternalId))
        )
      )
    );
    const listed = async (customerId: string) =>
      (await portalInboxService.listThreads({ organizationId: ORG, customerId })).threads.map(
        (row) => row.id
      );
    expect(await listed(CLIENT_A)).toEqual(['thread-a']);
    expect(await listed(CLIENT_B)).toEqual(['thread-b']);
    db.socialInboxThread.findMany.mockReset().mockResolvedValue([]);
  });

  it('does not select assignee, AI draft, or external ids on list', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([]);
    await portalInboxService.listThreads({ organizationId: ORG, customerId: CLIENT_A });
    const select = (
      db.socialInboxThread.findMany.mock.calls[0]?.[0] as { select: Record<string, unknown> }
    ).select;
    expect(select.assigneeId).toBeUndefined();
    expect(select.aiDraft).toBeUndefined();
    expect(select.externalId).toBeUndefined();
    expect(select.channelInternalId).toBeUndefined();
  });

  it('loads thread detail only inside portal where (org + client)', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([]);
    db.socialInboxThread.findFirst.mockResolvedValueOnce(null);
    await expect(
      portalInboxService.getThread({ organizationId: ORG, customerId: CLIENT_A }, 'thread-b')
    ).rejects.toThrow(/not found/i);

    expect(whereOf(db.socialInboxThread.findFirst)).toMatchObject({
      id: 'thread-b',
      organizationId: ORG,
      hiddenAt: null,
      OR: [{ customerId: CLIENT_A }],
    });
  });

  it('replies with forced client scope and audits approverId', async () => {
    db.socialIntegration.findMany.mockResolvedValue([{ internalId: 'page-a' }]);
    db.socialInboxThread.findFirst.mockResolvedValueOnce({
      id: 'thread-a',
      platform: 'instagram',
      kind: 'dm',
      contactName: 'Alex',
      lastPreview: 'Hi',
      lastMessageAt: new Date('2026-11-17T09:00:00.000Z'),
      messages: [],
    });

    await portalInboxService.reply(sessionA, 'thread-a', 'Thanks');

    expect(inboxService.reply).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      'thread-a',
      'Thanks',
      { sentBy: 'client', senderName: null }
    );
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'portal.inbox.reply',
        targetType: 'inbox_thread',
        targetId: 'thread-a',
        metadata: expect.objectContaining({
          customerId: CLIENT_A,
          approverId: 'apr-a',
        }),
      })
    );
  });

  it("puts the client's own name on an answer, never an email or a name staff borrowed", async () => {
    const senderName = async (session: Parameters<typeof portalInboxService.reply>[0]) => {
      db.socialInboxThread.findFirst.mockResolvedValueOnce({
        id: 'thread-a',
        platform: 'website',
        kind: 'dm',
        lastMessageAt: new Date(),
        messages: [],
      });
      await portalInboxService.reply(session, 'thread-a', 'Thanks');
      return vi.mocked(inboxService.reply).mock.lastCall?.[3]?.senderName;
    };
    db.clientApprover.findFirst.mockResolvedValueOnce({ name: ' Asha Verma ' });
    expect(await senderName(sessionA)).toBe('Asha Verma');
    expect(db.clientApprover.findFirst.mock.calls[0][0]).toEqual({
      where: { id: 'apr-a', organizationId: ORG, customerId: CLIENT_A },
      select: { name: true },
    });
    db.clientApprover.findFirst.mockResolvedValueOnce({ name: null });
    expect(await senderName(sessionA)).toBeNull();
    db.clientApprover.findFirst.mockResolvedValueOnce({ name: 'Asha Verma' });
    expect(await senderName({ ...sessionA, agencyPreview: true })).toBeNull();
    db.clientApprover.findFirst.mockReset().mockResolvedValue(null);
  });

  it('shows pictures as pictures, and never loads one from an unknown host', async () => {
    const own = '/api/social/media/files/2026/12/a.jpg';
    const row = (id: string, body: string, media: unknown) => ({
      id,
      direction: 'inbound',
      sentBy: null,
      body,
      media,
      createdAt: new Date(),
    });
    db.socialInboxThread.findFirst.mockResolvedValueOnce({
      id: 'thread-a',
      platform: 'instagram',
      kind: 'dm',
      lastMessageAt: new Date(),
      messages: [
        row('new', '[Image]', [{ type: 'image', url: own, name: null }]),
        row('old', '[Image] https://scontent.xx.fbcdn.net/a.jpg', null),
        row('odd', '[Image] https://evil.test/a.jpg', null),
      ],
    });
    const { messages } = await portalInboxService.getThread(sessionA, 'thread-a');
    expect(messages.map(({ body, media }) => [body, media.map(({ url }) => url)])).toEqual([
      ['', [own]],
      ['', ['https://scontent.xx.fbcdn.net/a.jpg']],
      ['[Image] https://evil.test/a.jpg', []],
    ]);
  });

  it('never uses another client id when building scope for reply', async () => {
    db.socialIntegration.findMany.mockResolvedValue([{ internalId: 'page-a' }]);
    db.socialInboxThread.findFirst.mockResolvedValueOnce({
      id: 'thread-a',
      platform: 'facebook',
      kind: 'comment',
      contactName: null,
      lastPreview: 'Ok',
      lastMessageAt: new Date(),
      messages: [],
    });

    await portalInboxService.reply(sessionA, 'thread-a', 'Noted');
    const scope = (inboxService.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      customerIds: string[];
    };
    expect(scope.customerIds).toEqual([CLIENT_A]);
    expect(scope.customerIds).not.toContain(CLIENT_B);
  });

  it('never asks for team notes, labels or who sent a message', async () => {
    db.socialInboxThread.findFirst.mockResolvedValueOnce({
      id: 'thread-a',
      platform: 'instagram',
      kind: 'dm',
      contactName: 'Alex',
      lastPreview: 'Hi',
      lastMessageAt: new Date(),
      messages: [],
    });
    const detail = await portalInboxService.getThread(sessionA, 'thread-a');
    const { select } = db.socialInboxThread.findFirst.mock.calls[0][0] as {
      select: Record<string, unknown>;
    };
    for (const field of ['notes', 'labels', 'autoLogs', 'assignee']) {
      expect(select).not.toHaveProperty(field);
      expect(detail).not.toHaveProperty(field);
    }
  });
});

describe('which chats wait for an answer', () => {
  beforeEach(() => vi.clearAllMocks());

  const thread = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    platform: 'instagram',
    kind: 'dm',
    contactName: null,
    lastPreview: null,
    lastMessageAt: new Date(),
    lastDirection: 'inbound',
    status: 'open',
    closedAt: null,
    messages: [{ direction: 'inbound', sentBy: null }],
    ...over,
  });

  it('a closed chat and a deleted comment are closed and wait for nobody', async () => {
    db.socialInboxThread.findMany.mockResolvedValueOnce([
      thread('open'),
      thread('settled', { status: 'closed' }),
      thread('deleted', { closedAt: new Date() }),
      thread('answered', { lastDirection: 'outbound' }),
    ]);
    const { threads } = await portalInboxService.listThreads(sessionA);
    expect(threads.map((row) => [row.id, row.awaitingReply, row.unreadCount, row.closed])).toEqual([
      ['open', true, 1, false],
      ['settled', false, 0, true],
      ['deleted', false, 0, true],
      ['answered', false, 0, false],
    ]);
  });

  it('every view and every count stays with the client and leaves hidden ones out', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([]);
    db.socialInboxThread.count.mockImplementation(async ({ where }) =>
      where.lastDirection ? 2 : where.NOT ? 1 : 5
    );
    const { counts } = await portalInboxService.listThreads(sessionA, 'waiting');
    expect(counts).toEqual({ all: 5, waiting: 2, closed: 1 });
    expect(whereOf(db.socialInboxThread.findMany)).toMatchObject({
      status: 'open',
      closedAt: null,
      lastDirection: 'inbound',
    });
    for (const [{ where }] of [
      ...db.socialInboxThread.findMany.mock.calls,
      ...db.socialInboxThread.count.mock.calls,
    ]) {
      expect(where).toMatchObject({
        organizationId: ORG,
        hiddenAt: null,
        OR: [{ customerId: CLIENT_A }],
      });
    }
  });
});
