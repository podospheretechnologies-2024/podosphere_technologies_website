import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
const db = vi.hoisted(() => ({
  socialInboxThread: { findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  socialInboxMessage: { create: vi.fn(), findMany: vi.fn() },
  socialWebsiteVisitor: { findUnique: vi.fn() },
  socialIntegration: { findFirst: vi.fn(), findMany: vi.fn() },
  socialInboxAutoSettings: { findFirst: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => true }));
vi.mock('../integrations/integration.service', () => ({ integrationService: {} }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));

import { organizationScope } from '@/shared/server/client-scope';
import { askClaude } from '../ai/claude.client';
import { inboxService } from './inbox.service';
import { websiteInboxChannel } from './website-channel';

const scope = organizationScope('org-1', 'client-1');
const DAYS = 24 * 3_600_000;
const message = {
  id: 'm-1',
  direction: 'inbound',
  kind: 'dm',
  externalId: 'message-0001',
  body: 'Do you build shops?',
  sentBy: null,
  senderName: null,
  hiddenAt: null,
  // Older than any of Meta's windows: they do not count here.
  createdAt: new Date(Date.now() - 30 * DAYS),
};
const thread = {
  id: 'thread-1',
  organizationId: 'org-1',
  customerId: 'client-1',
  platform: 'website',
  kind: 'dm',
  channelInternalId: 'channel-1',
  externalId: 'visitor-1',
  contactName: 'Asha',
  lastPreview: message.body,
  lastMessageAt: new Date(),
  assigneeId: null,
  slaDueAt: null,
  firstResponseAt: null,
  messages: [message],
  notes: [],
};
const visitor = (over: object = {}, channel: object = {}) => ({
  id: 'visitor-1',
  tokenHash: 'hash',
  name: 'Asha',
  phone: null,
  pagePath: '/services',
  lastSeenAt: new Date('2026-12-26T10:00:00Z'),
  endedAt: null,
  channel: { siteUrl: 'https://www.example.com', active: true, deletedAt: null, ...channel },
  ...over,
});
const unreachable = [
  ['no visitor', null],
  ['an ended chat', visitor({ endedAt: new Date() })],
  ['a stopped website', visitor({}, { active: false })],
  ['a removed website', visitor({}, { deletedAt: new Date() })],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  db.socialInboxThread.findFirst.mockResolvedValue(thread);
  db.socialInboxThread.update.mockImplementation(async ({ data }) => ({ ...thread, ...data }));
  db.socialInboxMessage.create.mockImplementation(async ({ data }) => ({
    id: 'm-2',
    createdAt: new Date(),
    ...data,
  }));
  db.socialInboxAutoSettings.findFirst.mockResolvedValue({ enabled: true });
});

describe('a reply on a website chat', () => {
  it('is stored for the visitor to fetch, without Meta and without pausing auto replies', async () => {
    db.socialWebsiteVisitor.findUnique.mockResolvedValue(visitor());
    await inboxService.reply(scope, 'thread-1', 'Yes, we do.', { senderName: 'Riya Mehta' });
    expect(db.socialInboxMessage.create.mock.calls[0][0].data).toMatchObject({
      direction: 'outbound',
      sentBy: 'team',
      body: 'Yes, we do.',
      externalId: null,
    });
    expect(db.socialInboxThread.update.mock.calls[0][0].data).not.toHaveProperty('autoPausedAt');
    expect(db.socialIntegration.findFirst).not.toHaveBeenCalled();
    expect(db.socialIntegration.findMany).not.toHaveBeenCalled();
  });

  it.each(unreachable)('is refused and not stored: %s', async (_name, row) => {
    db.socialWebsiteVisitor.findUnique.mockResolvedValue(row);
    await expect(inboxService.reply(scope, 'thread-1', 'Yes')).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('would not reach them'),
    });
    expect(db.socialInboxMessage.create).not.toHaveBeenCalled();
  });

  it('cannot go under a comment', async () => {
    await expect(inboxService.reply(scope, 'thread-1', 'Yes', { as: 'comment' })).rejects.toThrow();
    for (const call of [websiteInboxChannel.replyToComment, websiteInboxChannel.sendPrivateReply]) {
      await expect(call(scope, thread, 'c-1', 'Yes')).rejects.toThrow('has no comments');
    }
  });
});

describe('the open chat', () => {
  it('shows who writes, never the token, and has no 24-hour window', async () => {
    db.socialInboxThread.findFirst.mockResolvedValue({ ...thread, websiteVisitor: visitor() });
    const detail = await inboxService.getThread(scope, 'thread-1');
    expect(detail).toMatchObject({
      canReplyAs: ['dm'],
      dmBlockedReason: null,
      dmWindowEndsAt: null,
      website: {
        name: 'Asha',
        phone: null,
        pagePath: '/services',
        siteUrl: 'https://www.example.com',
        lastSeenAt: '2026-12-26T10:00:00.000Z',
        endedAt: null,
      },
    });
    expect(JSON.stringify(detail)).not.toContain('hash');
  });

  it.each(unreachable)('offers no reply: %s', async (_name, websiteVisitor) => {
    db.socialInboxThread.findFirst.mockResolvedValue({ ...thread, websiteVisitor });
    expect(await inboxService.getThread(scope, 'thread-1')).toMatchObject({
      canReplyAs: [],
      dmBlockedReason: expect.any(String),
    });
  });
});

it('AI triage never gets the words of a website visitor', async () => {
  await expect(inboxService.triage(scope, 'thread-1')).rejects.toMatchObject({ status: 400 });
  expect(askClaude).not.toHaveBeenCalled();
});

describe('search', () => {
  const row = (id: string, over = {}) => ({ ...thread, id, labels: [], ...over });
  const partsOf = () => db.socialInboxThread.findMany.mock.calls[0][0].where.AND;

  it('looks into messages from 3 letters on, always inside the scope', async () => {
    db.socialInboxThread.findMany.mockResolvedValue([]);
    await inboxService.listThreads(scope, { search: 'bl' });
    expect(partsOf()[1].OR).toHaveLength(2);
    expect(db.socialInboxMessage.findMany).not.toHaveBeenCalled();
    db.socialInboxThread.findMany.mockClear();

    await inboxService.listThreads(scope, { search: 'blue' });
    expect(partsOf()[0]).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-1'] },
    });
    expect(partsOf()[1].OR).toContainEqual({ messages: { some: { body: { contains: 'blue' } } } });
  });

  it('shows the newest older message that matched, cut around the words', async () => {
    db.socialInboxThread.findMany.mockResolvedValue([
      row('by-name', { contactName: 'Blue Shop' }),
      row('by-message'),
    ]);
    db.socialInboxMessage.findMany.mockResolvedValue([
      { threadId: 'by-message', body: `${'a '.repeat(100)}the BLUE saree ${'b '.repeat(100)}` },
      { threadId: 'by-message', body: 'an older blue one' },
    ]);
    const [byName, byMessage] = await inboxService.listThreads(scope, { search: 'blue' });
    expect(byName.foundText).toBeNull();
    expect(byMessage.foundText).toMatch(/^….*the BLUE saree .*…$/);
    expect(byMessage.foundText!.length).toBeLessThanOrEqual(122);
    expect(db.socialInboxMessage.findMany.mock.calls[0][0].where.threadId).toEqual({
      in: ['by-message'],
    });
  });

  it('has no found text without a search', async () => {
    db.socialInboxThread.findMany.mockResolvedValue([row('one')]);
    expect((await inboxService.listThreads(scope))[0].foundText).toBeNull();
  });
});
