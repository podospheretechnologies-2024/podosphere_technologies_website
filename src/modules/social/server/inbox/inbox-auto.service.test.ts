import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const db = {
  settings: vi.fn(),
  rules: vi.fn(),
  message: vi.fn(),
  messageCreate: vi.fn(),
  thread: vi.fn(),
  threadUpdate: vi.fn(),
  threadUpdateMany: vi.fn(),
  logCount: vi.fn(),
  logUpdate: vi.fn(),
  logDelete: vi.fn(),
  logFind: vi.fn(),
  assignee: vi.fn(),
};
/** Stands in for the unique key on the log table. */
const claimed = new Map<string, Record<string, unknown>>();
const logCreate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
  const key = `${data.customerId}|${data.inboundExternalId}|${data.action}`;
  if (claimed.has(key)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
  claimed.set(key, data);
  return { id: key };
});

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialInboxAutoSettings: { findFirst: (...a: unknown[]) => db.settings(...a) },
    socialInboxAutoRule: { findMany: (...a: unknown[]) => db.rules(...a) },
    socialInboxAutoLog: {
      create: (a: { data: Record<string, unknown> }) => logCreate(a),
      update: (...a: unknown[]) => db.logUpdate(...a),
      delete: (...a: unknown[]) => db.logDelete(...a),
      findFirst: (...a: unknown[]) => db.logFind(...a),
      count: (...a: unknown[]) => db.logCount(...a),
    },
    socialInboxMessage: {
      findFirst: (...a: unknown[]) => db.message(...a),
      create: (...a: unknown[]) => db.messageCreate(...a),
    },
    socialChatAssignSettings: { findUnique: async () => null },
    socialInboxThread: {
      findUnique: async () => ({ assigneeId: null }),
      findFirst: (...a: unknown[]) => db.thread(...a),
      update: (...a: unknown[]) => db.threadUpdate(...a),
      updateMany: (...a: unknown[]) => db.threadUpdateMany(...a),
    },
    user: { findFirst: () => db.assignee() },
  },
}));

const askClaude = vi.fn();
vi.mock('../ai/claude.client', () => ({ askClaude: (...a: unknown[]) => askClaude(...a) }));
const brandKit = vi.fn();
vi.mock('../ai/brand-kit.service', () => ({
  brandKitService: { get: (...a: unknown[]) => brandKit(...a) },
}));
const notify = vi.fn(async () => null);
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: (...a: unknown[]) => notify(...(a as [])) },
}));

const replyToComment = vi.fn();
const sendDirect = vi.fn();
const sendPrivateReply = vi.fn();
vi.mock('./inbox-channels', () => ({
  channelFor: () => ({ replyToComment, sendDirect, sendPrivateReply }),
}));

import { HttpError } from '@/shared/server/http-error';
import { inboxAutoService } from './inbox-auto.service';

const job = {
  organizationId: 'org-1',
  customerId: 'client-1',
  threadId: 'thread-1',
  messageId: 'message-1',
};
const scope = { organizationId: 'org-1', customerIds: ['client-1'] };

const settings = (over = {}) => ({
  enabled: true,
  enabledAt: null,
  hoursStart: '00:00',
  hoursEnd: '00:00',
  hoursTimezone: 'Asia/Kolkata',
  hoursDays: [0, 1, 2, 3, 4, 5, 6],
  handoverKeywords: ['team'],
  handoverMessage: 'Someone will reply here.',
  signature: 'Automatic reply.',
  assigneeId: 'user-9',
  ...over,
});
const rule = (over = {}) => ({
  id: 'rule-1',
  name: 'Price',
  active: true,
  source: 'both',
  platform: null,
  postExternalId: null,
  trigger: 'keyword',
  keywords: ['price'],
  when: 'always',
  replyWith: 'text',
  commentText: 'We sent you a message.',
  dmText: 'Websites start from ₹30,000.',
  aiNotes: null,
  handOver: false,
  priority: 100,
  ...over,
});

type Row = Record<string, unknown>;
/** The incoming message with its chat, as the database returns it. */
function incoming(message: Row = {}, thread: Row = {}, earlier: Row[] = []) {
  const row = {
    id: 'message-1',
    direction: 'inbound',
    kind: 'dm',
    body: 'price?',
    externalId: 'mid-1',
    postExternalId: null,
    hiddenAt: null,
    sentBy: null,
    createdAt: new Date(),
    ...message,
  };
  return {
    ...row,
    thread: {
      id: 'thread-1',
      organizationId: 'org-1',
      customerId: 'client-1',
      platform: 'instagram',
      channelInternalId: 'ig-1',
      externalId: 'person-1',
      contactName: 'asha',
      assigneeId: null,
      slaDueAt: new Date(),
      firstResponseAt: null,
      autoPausedAt: null,
      hiddenAt: null,
      closedAt: null,
      lastMessageAt: row.createdAt,
      messages: [row, ...earlier],
      ...thread,
    },
  };
}
const aiRule = (over = {}) =>
  rule({ replyWith: 'ai_send', commentText: null, dmText: null, ...over });
const lastStatus = () => (db.logUpdate.mock.lastCall?.[0] as { data: Row }).data;

beforeEach(() => {
  vi.clearAllMocks();
  claimed.clear();
  db.settings.mockResolvedValue(settings());
  db.rules.mockResolvedValue([rule()]);
  db.message.mockResolvedValue(incoming());
  db.thread.mockResolvedValue({ autoPausedAt: null, messages: [] });
  db.logCount.mockResolvedValue(0);
  db.assignee.mockResolvedValue({ role: 'ADMIN', clientMemberships: [] });
  brandKit.mockResolvedValue({ what_we_sell: 'Websites start from ₹30,000' });
  db.logDelete.mockImplementation(async ({ where }: { where: { id: string } }) =>
    claimed.delete(where.id)
  );
  const sent = { externalId: 'out-1', integration: { id: 'i', internalId: 'ig-1' } };
  for (const send of [replyToComment, sendDirect, sendPrivateReply]) send.mockResolvedValue(sent);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

const nothingSent = () => {
  for (const send of [replyToComment, sendDirect, sendPrivateReply]) {
    expect(send).not.toHaveBeenCalled();
  }
  expect(logCreate).not.toHaveBeenCalled();
};

describe('inboxAutoService.run', () => {
  it('answers a direct message and marks the chat answered', async () => {
    expect(await inboxAutoService.run(job)).toBe('sent');
    expect(sendDirect).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ externalId: 'person-1' }),
      'Websites start from ₹30,000.\n\nAutomatic reply.'
    );
    expect(db.messageCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ direction: 'outbound', kind: 'dm', sentBy: 'auto' }),
    });
    expect(lastStatus()).toMatchObject({ status: 'sent' });
    expect(db.threadUpdateMany.mock.calls[0][0].data).toMatchObject({
      lastDirection: 'outbound',
      unread: false,
    });
  });

  it.each([
    ['no settings yet', null],
    ['switched off', settings({ enabled: false })],
  ])('sends nothing with %s', async (_name, row) => {
    db.settings.mockResolvedValue(row);
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('reads switch, rules and message only for the client of the job', async () => {
    await inboxAutoService.run(job);
    const owner = { organizationId: 'org-1', customerId: 'client-1' };
    expect(db.settings.mock.calls[0][0].where).toMatchObject(owner);
    expect(db.settings.mock.calls[0][0].where.customer).toEqual({ deletedAt: null });
    expect(db.rules.mock.calls[0][0].where).toMatchObject({ ...owner, active: true });
    expect(db.message.mock.calls[0][0].where.thread).toEqual({ id: 'thread-1', ...owner });
  });

  it('does not repeat an answer that went out with the line under it', async () => {
    const earlier = {
      direction: 'outbound',
      kind: 'dm',
      sentBy: 'auto',
      body: 'Websites start from ₹30,000.\n\nAutomatic reply.',
      createdAt: new Date(Date.now() - 30_000),
    };
    db.message.mockResolvedValue(incoming({}, {}, [earlier]));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('sends once when the same message comes twice', async () => {
    await inboxAutoService.run(job);
    await inboxAutoService.run(job);
    expect(sendDirect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a person took over', {}, { autoPausedAt: new Date() }, []],
    ['the comment is hidden', {}, { hiddenAt: new Date() }, []],
    ['the message is two days old', { createdAt: new Date(Date.now() - 2 * 86400_000) }, {}, []],
    [
      'the team answered meanwhile',
      { createdAt: new Date(Date.now() - 60_000) },
      {},
      [{ id: 'm2', direction: 'outbound', kind: 'dm', sentBy: 'team', createdAt: new Date() }],
    ],
    ['no rule matches', { body: 'nice' }, {}, []],
  ])('stays quiet when %s', async (_name, message, thread, earlier) => {
    db.message.mockResolvedValue(incoming(message, thread, earlier));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('stops after five automatic messages an hour in one chat', async () => {
    const autos = Array.from({ length: 5 }, (_, i) => ({
      id: `a${i}`,
      direction: 'outbound',
      kind: 'dm',
      sentBy: 'auto',
      body: `text ${i}`,
      createdAt: new Date(Date.now() - 600_000),
    }));
    db.message.mockResolvedValue(incoming({}, {}, autos));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('stops at the hourly limit of the client', async () => {
    db.logCount.mockResolvedValue(200);
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  describe('comments', () => {
    beforeEach(() => {
      db.message.mockResolvedValue(incoming({ kind: 'comment', externalId: 'comment-1' }));
    });

    it('sends the private message first, then the public answer', async () => {
      expect(await inboxAutoService.run(job)).toBe('sent');
      expect(sendPrivateReply.mock.calls[0].slice(2)).toEqual([
        'comment-1',
        expect.stringContaining('₹30,000'),
      ]);
      expect(replyToComment.mock.calls[0].slice(2)).toEqual([
        'comment-1',
        'We sent you a message.',
      ]);
      expect(sendDirect).not.toHaveBeenCalled();
      expect(sendPrivateReply.mock.invocationCallOrder[0]).toBeLessThan(
        replyToComment.mock.invocationCallOrder[0]
      );
    });

    it('does not claim "we sent you a message" when Meta refused it', async () => {
      sendPrivateReply.mockRejectedValue(new HttpError(403, 'Meta permission denied'));
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(replyToComment).not.toHaveBeenCalled();
      expect(lastStatus()).toMatchObject({ status: 'failed', error: 'Meta permission denied' });
      expect(db.threadUpdateMany).not.toHaveBeenCalled();
    });

    it('uses the rule for the post the comment stands under', async () => {
      db.rules.mockResolvedValue([
        rule(),
        rule({ id: 'demo', dmText: 'Demo', postExternalId: 'p7' }),
      ]);
      const comment = { kind: 'comment', externalId: 'comment-1' };
      db.message.mockResolvedValue(incoming({ ...comment, postExternalId: 'p7' }));
      await inboxAutoService.run(job);
      expect(sendPrivateReply.mock.calls[0][3]).toContain('Demo');
      db.message.mockResolvedValue(incoming({ ...comment, externalId: 'comment-2' }));
      await inboxAutoService.run(job);
      expect(sendPrivateReply.mock.calls[1][3]).toContain('₹30,000');
    });

    describe('that wait for a limit', () => {
      const held = { ...job, heldForRule: 'rule-1' };
      const waiting = { waitingForRule: 'rule-1' };
      const daysAgo = (days: number, over: Row = {}, thread: Row = {}, earlier: Row[] = []) =>
        db.message.mockResolvedValue(
          incoming(
            {
              kind: 'comment',
              externalId: 'comment-1',
              createdAt: new Date(Date.now() - days * 86400_000),
              ...over,
            },
            thread,
            earlier
          )
        );

      it('keep the private message for later, and leave room for direct messages', async () => {
        db.logCount.mockResolvedValue(150);
        expect(await inboxAutoService.run(job)).toEqual(waiting);
        nothingSent();
        db.message.mockResolvedValue(incoming());
        expect(await inboxAutoService.run(job)).toBe('sent');
      });

      it.each([
        ['has no private message', rule({ source: 'comment', dmText: null })],
        ['is only drafted', rule({ replyWith: 'ai_draft' })],
      ])('are dropped as before when the answer %s', async (_name, row) => {
        db.rules.mockResolvedValue([row]);
        db.logCount.mockResolvedValue(200);
        expect(await inboxAutoService.run(job)).toBe('skipped');
        nothingSent();
      });

      it('are answered within seven days, others only within one', async () => {
        daysAgo(2);
        expect(await inboxAutoService.run(job)).toBe('skipped');
        daysAgo(7);
        expect(await inboxAutoService.run(held)).toBe('skipped');
        nothingSent();
        daysAgo(2);
        expect(await inboxAutoService.run(held)).toBe('sent');
        expect(await inboxAutoService.run(held)).toBe('skipped');
        expect(sendPrivateReply).toHaveBeenCalledTimes(1);
        expect(replyToComment).toHaveBeenCalledTimes(1);
      });

      it.each([
        [
          'the switch is off',
          () => {
            daysAgo(2);
            db.settings.mockResolvedValue(settings({ enabled: false }));
          },
        ],
        ['the comment was hidden or deleted', () => daysAgo(2, { hiddenAt: new Date() })],
        ['the comment was deleted here', () => daysAgo(2, {}, { closedAt: new Date() })],
        ['a person took over', () => daysAgo(2, {}, { autoPausedAt: new Date() })],
        [
          'a person answered',
          () =>
            daysAgo(2, {}, {}, [
              {
                id: 'm2',
                direction: 'outbound',
                kind: 'comment',
                sentBy: 'team',
                createdAt: new Date(Date.now() - 86400_000),
              },
            ]),
        ],
        ['the team closed the chat', () => daysAgo(2, {}, { status: 'closed' })],
        [
          'the comment was edited',
          () =>
            daysAgo(2, {}, {}, [
              {
                id: 'm2',
                direction: 'inbound',
                kind: 'comment',
                externalId: 'comment-1',
                body: 'never mind',
                createdAt: new Date(),
              },
            ]),
        ],
        [
          'its rule was removed and another one fits',
          () => {
            daysAgo(2);
            db.rules.mockResolvedValue([rule({ id: 'rule-2', trigger: 'any', keywords: [] })]);
          },
        ],
        [
          'the private message was taken out of the rule',
          () => {
            daysAgo(2);
            db.rules.mockResolvedValue([rule({ source: 'comment', dmText: null })]);
          },
        ],
      ])('get nothing when %s meanwhile', async (_name, meanwhile) => {
        meanwhile();
        expect(await inboxAutoService.run(held)).toBe('skipped');
        nothingSent();
      });

      it('follow the working hours of the moment the person wrote', async () => {
        // Monday 28 Dec 2026, 18:55 and 19:10 in India.
        vi.useFakeTimers({ now: new Date('2026-12-28T13:40:00Z'), toFake: ['Date'] });
        try {
          db.settings.mockResolvedValue(settings({ hoursStart: '10:00', hoursEnd: '19:00' }));
          db.rules.mockResolvedValue([rule({ when: 'open_hours' })]);
          daysAgo(0, { createdAt: new Date('2026-12-28T13:25:00Z') });
          expect(await inboxAutoService.run(job)).toBe('skipped');
          expect(await inboxAutoService.run(held)).toBe('sent');
        } finally {
          vi.useRealTimers();
        }
      });

      it('wait too when Meta slows us down, and the others stop asking Meta', async () => {
        const slowed = { ...held, customerId: 'client-slow' };
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          sendPrivateReply.mockRejectedValueOnce(new HttpError(429, 'slow down'));
          expect(await inboxAutoService.run(slowed, { lastAttempt: false })).toEqual(waiting);
          expect(replyToComment).not.toHaveBeenCalled();
          expect(claimed.size).toBe(0);
          const other = { kind: 'comment', externalId: 'comment-2' };
          db.message.mockResolvedValue(incoming(other));
          expect(await inboxAutoService.run({ ...slowed, heldForRule: undefined })).toEqual(
            waiting
          );
          expect(sendPrivateReply).toHaveBeenCalledTimes(1);
          vi.advanceTimersByTime(15 * 60_000);
          expect(await inboxAutoService.run(slowed)).toBe('sent');
          expect(sendPrivateReply).toHaveBeenCalledTimes(2);
          expect(replyToComment).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('send one private message to a person who commented twice meanwhile', async () => {
        const told = {
          id: 'a1',
          direction: 'outbound',
          kind: 'dm',
          sentBy: 'auto',
          body: 'Websites start from ₹30,000.\n\nAutomatic reply.',
          createdAt: new Date(Date.now() - 300_000),
        };
        daysAgo(2, {}, {}, [told]);
        expect(await inboxAutoService.run(held)).toBe('skipped');
        nothingSent();
        // The same message from an earlier try for this comment: the public answer still goes out.
        claimed.set('client-1|comment-1|dm', {});
        db.logFind.mockResolvedValue({ status: 'sent' });
        expect(await inboxAutoService.run(held)).toBe('sent');
        expect(sendPrivateReply).not.toHaveBeenCalled();
        expect(replyToComment).toHaveBeenCalledTimes(1);
      });

      it('leave the chat waiting when the person wrote something else since', async () => {
        const question = {
          id: 'm2',
          direction: 'inbound',
          kind: 'dm',
          externalId: 'mid-2',
          body: 'Can I visit?',
          createdAt: new Date(),
        };
        daysAgo(2, {}, {}, [question]);
        expect(await inboxAutoService.run(held)).toBe('sent');
        expect(db.threadUpdateMany).not.toHaveBeenCalled();
      });
    });

    it('goes on where it stopped after a rate limit, without sending twice', async () => {
      replyToComment.mockRejectedValueOnce(new HttpError(429, 'slow down'));
      await expect(inboxAutoService.run(job, { lastAttempt: false })).rejects.toThrow('slow down');
      expect(await inboxAutoService.run(job, { lastAttempt: true })).toBe('sent');
      expect(sendPrivateReply).toHaveBeenCalledTimes(1);
      expect(replyToComment).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    [
      'a person took over',
      () => db.thread.mockResolvedValue({ autoPausedAt: new Date(), messages: [] }),
    ],
    [
      'a person answered',
      () => db.thread.mockResolvedValue({ autoPausedAt: null, messages: [{ id: 'm9' }] }),
    ],
    [
      'the switch was turned off',
      () =>
        db.settings
          .mockResolvedValueOnce(settings())
          .mockResolvedValue(settings({ enabled: false })),
    ],
    [
      'the comment was hidden',
      () => db.thread.mockResolvedValue({ autoPausedAt: null, messages: [{ id: 'message-1' }] }),
    ],
  ])('keeps the answer as a draft when %s while it was written', async (_name, meanwhile) => {
    meanwhile();
    expect(await inboxAutoService.run(job)).toBe('skipped');
    expect(sendDirect).not.toHaveBeenCalled();
    expect(lastStatus()).toMatchObject({ status: 'draft' });
  });

  it('looks for a hidden comment right before sending', async () => {
    db.thread.mockResolvedValue({ autoPausedAt: null, messages: [{ id: 'message-1' }] });
    await inboxAutoService.run(job);
    expect(db.thread.mock.calls[0][0].select.messages.where.OR[0]).toEqual({
      id: 'message-1',
      hiddenAt: { not: null },
    });
    expect(lastStatus()).toMatchObject({ error: 'The comment was hidden or deleted.' });
  });

  it('leaves a chat alone that the team was handling before the switch', async () => {
    db.settings.mockResolvedValue(settings({ enabledAt: new Date(Date.now() - 60_000) }));
    const reply = { direction: 'outbound', kind: 'dm', sentBy: 'team', body: 'Hi' };
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    db.message.mockResolvedValue(
      incoming({}, {}, [{ ...reply, id: 'm0', createdAt: minutesAgo(5) }])
    );
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('does not answer a message that was taken back or is hours old', async () => {
    db.rules.mockResolvedValue([rule({ trigger: 'any', keywords: [] })]);
    db.message.mockResolvedValue(incoming({ body: '[Message unsent by the person]' }));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    db.message.mockResolvedValue(incoming({ createdAt: new Date(Date.now() - 3 * 3600_000) }));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('greets once when the person writes twice in a row, and still answers a keyword', async () => {
    const createdAt = new Date(Date.now() - 5_000);
    const next = {
      id: 'm2',
      direction: 'inbound',
      kind: 'dm',
      body: 'hello?',
      createdAt: new Date(),
    };
    db.rules.mockResolvedValue([rule({ trigger: 'first_message', keywords: [] })]);
    db.message.mockResolvedValue(incoming({ createdAt }, {}, [next]));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    db.message.mockResolvedValue(incoming({}, {}, [{ ...next, createdAt }]));
    expect(await inboxAutoService.run(job)).toBe('sent');
    db.rules.mockResolvedValue([rule()]);
    db.message.mockResolvedValue(incoming({ createdAt, externalId: 'mid-3' }, {}, [next]));
    expect(await inboxAutoService.run(job)).toBe('sent');
  });

  it('gives up on a rate limit at the last try', async () => {
    sendDirect.mockRejectedValue(new HttpError(429, 'slow down'));
    expect(await inboxAutoService.run(job, { lastAttempt: true })).toBe('skipped');
    expect(lastStatus()).toMatchObject({ status: 'failed' });
  });

  it('hands over when the person asks for the team', async () => {
    db.message.mockResolvedValue(incoming({ body: 'talk to your team' }));
    expect(await inboxAutoService.run(job)).toBe('handover');
    expect(sendDirect.mock.calls[0][2]).toBe('Someone will reply here.');
    expect(db.threadUpdate.mock.calls[0][0].data).toMatchObject({
      autoPausedAt: expect.any(Date),
      unread: true,
    });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ email: false }));
    // Only the owner is written, and only when nobody took the chat meanwhile: it still waits.
    expect(db.threadUpdateMany.mock.calls).toEqual([
      [
        {
          where: { id: expect.any(String), assigneeId: null },
          data: { assigneeId: 'user-9', assignedAt: expect.any(Date) },
        },
      ],
    ]);
  });

  it('gives the chat to nobody when the saved person may not open this client', async () => {
    db.assignee.mockResolvedValue({
      role: 'MEMBER',
      clientMemberships: [{ customerId: 'other-client', permissions: ['inbox'] }],
    });
    db.message.mockResolvedValue(incoming({ body: 'talk to your team' }));
    expect(await inboxAutoService.run(job)).toBe('handover');
    const [{ data }] = db.threadUpdate.mock.calls[0];
    expect(data).toMatchObject({ autoPausedAt: expect.any(Date), unread: true });
    expect(data).not.toHaveProperty('assigneeId');
    expect(db.threadUpdateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['a greeting', { trigger: 'first_message', keywords: [] }],
    ['a closed-hours message', { trigger: 'any', keywords: [] }],
  ])('keeps the chat waiting for the team after %s', async (_name, over) => {
    db.rules.mockResolvedValue([rule({ dmText: 'We will reply soon.', ...over })]);
    expect(await inboxAutoService.run(job)).toBe('sent');
    expect(db.threadUpdateMany).not.toHaveBeenCalled();
  });

  it('says "we are closed" once, not under every message', async () => {
    db.rules.mockResolvedValue([rule({ trigger: 'any', keywords: [], dmText: 'We are closed.' })]);
    const earlier = {
      id: 'a1',
      direction: 'outbound',
      kind: 'dm',
      sentBy: 'auto',
      body: 'We are closed.\n\nAutomatic reply.',
      createdAt: new Date(Date.now() - 3 * 3600_000),
    };
    db.message.mockResolvedValue(incoming({}, {}, [earlier]));
    expect(await inboxAutoService.run(job)).toBe('skipped');
    nothingSent();
  });

  it('answers and then hands over when the rule says so', async () => {
    db.rules.mockResolvedValue([rule({ handOver: true })]);
    expect(await inboxAutoService.run(job)).toBe('handover');
    expect(sendDirect).toHaveBeenCalledTimes(1);
    // Nothing marks the chat as read.
    for (const [{ data }] of db.threadUpdateMany.mock.calls) expect(data).not.toHaveProperty('unread');
  });

  describe('AI answers', () => {
    const answer = (reply: string, over = {}) =>
      askClaude.mockResolvedValue({ canAnswer: true, needsPerson: false, reply, ...over });

    it('sends an answer that only uses known facts', async () => {
      db.rules.mockResolvedValue([aiRule()]);
      answer('Websites start from ₹30,000.');
      expect(await inboxAutoService.run(job)).toBe('sent');
      expect(sendDirect).toHaveBeenCalledTimes(1);
      expect(askClaude.mock.calls[0][0].scope).toEqual(scope);
    });

    it.each([
      ['a number the brand kit does not have', 'Websites start from ₹19,999.'],
      ['a blank', 'The price is [PRICE].'],
    ])('keeps %s as a draft', async (_name, reply) => {
      db.rules.mockResolvedValue([aiRule()]);
      answer(reply);
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(sendDirect).not.toHaveBeenCalled();
      expect(db.threadUpdate).toHaveBeenCalledWith({
        where: { id: 'thread-1' },
        data: { aiDraft: reply },
      });
      expect(lastStatus()).toMatchObject({ status: 'draft', body: reply });
    });

    it('still sends the private message after a rate limit, without a second public answer', async () => {
      db.message.mockResolvedValue(incoming({ kind: 'comment', externalId: 'comment-1' }));
      db.rules.mockResolvedValue([aiRule({ dmText: 'Fixed text' })]);
      db.logFind.mockResolvedValue({ status: 'sent' });
      answer('Websites start from ₹30,000.');
      sendPrivateReply.mockRejectedValueOnce(new HttpError(429, 'slow down'));
      await expect(inboxAutoService.run(job, { lastAttempt: false })).rejects.toThrow('slow down');
      expect(await inboxAutoService.run(job, { lastAttempt: true })).toBe('sent');
      expect(replyToComment).toHaveBeenCalledTimes(1);
      expect(sendPrivateReply).toHaveBeenCalledTimes(2);
      expect(askClaude).toHaveBeenCalledTimes(1);
    });

    it('keeps a Hindi answer that is too long for Instagram as a draft', async () => {
      db.rules.mockResolvedValue([aiRule()]);
      answer('क'.repeat(400));
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(lastStatus()).toMatchObject({ status: 'draft' });
    });

    it('never sends in draft mode, not even the private message of a comment', async () => {
      db.message.mockResolvedValue(incoming({ kind: 'comment', externalId: 'comment-1' }));
      db.rules.mockResolvedValue([aiRule({ replyWith: 'ai_draft', dmText: 'Fixed text' })]);
      answer('Websites start from ₹30,000.');
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(replyToComment).not.toHaveBeenCalled();
      expect(sendPrivateReply).not.toHaveBeenCalled();
      expect(lastStatus()).toMatchObject({ status: 'draft' });
    });

    it('tells the person that the team takes over when a person is needed', async () => {
      db.rules.mockResolvedValue([aiRule()]);
      answer('Sorry!', { needsPerson: true });
      expect(await inboxAutoService.run(job)).toBe('handover');
      expect(sendDirect.mock.calls[0][2]).toBe('Someone will reply here.');
    });

    it("does not answer for a client without a brand kit, with the agency's facts", async () => {
      db.rules.mockResolvedValue([aiRule()]);
      brandKit.mockResolvedValue({ example_posts: 'From ₹30,000' });
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(askClaude).not.toHaveBeenCalled();
      expect(lastStatus()).toMatchObject({ status: 'failed' });
    });

    it('leaves the message to the team when the AI fails', async () => {
      db.rules.mockResolvedValue([aiRule()]);
      askClaude.mockRejectedValue(new HttpError(503, 'AI is not configured'));
      expect(await inboxAutoService.run(job)).toBe('skipped');
      expect(lastStatus()).toMatchObject({ status: 'failed', error: 'AI is not configured' });
    });
  });
});

describe('inboxAutoService.recordEcho', () => {
  const sentAt = Date.now();
  const echo = {
    organizationId: 'org-1',
    customerId: 'client-1',
    platform: 'instagram',
    contactExternalId: 'person-1',
    messageExternalId: 'mid-out',
    body: 'Hi, Ravi here',
    sentAt,
  };
  const chat = (secondsBefore: number, extra: Row[] = []) => ({
    id: 'thread-1',
    messages: [
      ...extra,
      {
        direction: 'inbound',
        externalId: 'mid-1',
        createdAt: new Date(sentAt - secondsBefore * 1000),
      },
    ],
  });

  it('ignores a message we sent ourselves', async () => {
    db.thread.mockResolvedValue(
      chat(60, [{ direction: 'outbound', externalId: 'mid-out', createdAt: new Date(sentAt) }])
    );
    expect(await inboxAutoService.recordEcho(echo)).toBe('known');
    expect(db.messageCreate).not.toHaveBeenCalled();
  });

  it('goes quiet when a person answered in the Instagram app', async () => {
    db.thread.mockResolvedValue(chat(60));
    expect(await inboxAutoService.recordEcho(echo)).toBe('paused');
    expect(db.threadUpdate.mock.calls[0][0].data).toMatchObject({
      autoPausedAt: expect.any(Date),
      lastDirection: 'outbound',
      firstResponseAt: new Date(sentAt),
    });
  });

  it('keeps a photo sent from the app as a photo', async () => {
    db.thread.mockResolvedValue(chat(60));
    const media = [
      { type: 'image' as const, url: 'https://scontent.xx.fbcdn.net/a.jpg', name: null },
    ];
    const body = `[Image] ${media[0].url}`;
    await inboxAutoService.recordEcho({ ...echo, body, preview: '[Image]', media });
    expect(db.messageCreate.mock.calls[0][0].data).toMatchObject({ body, media });
    expect(db.threadUpdate.mock.calls[0][0].data.lastPreview).toBe('[Image]');
  });

  it("does not take Meta's own instant reply for a person", async () => {
    db.thread.mockResolvedValue(chat(2));
    expect(await inboxAutoService.recordEcho(echo)).toBe('stored');
    expect(db.threadUpdate).not.toHaveBeenCalled();
  });
});

describe('inboxAutoService.preview', () => {
  const owner = { organizationId: 'org-1', customerId: 'client-1' };

  it('shows the answer while everything is off, and sends and stores nothing', async () => {
    db.settings.mockResolvedValue(null);
    const result = await inboxAutoService.preview(owner, {
      kind: 'comment',
      platform: 'instagram',
      text: 'Price?',
      firstMessage: true,
      postExternalId: null,
    });
    expect(result).toMatchObject({ outcome: 'reply', commentText: 'We sent you a message.' });
    expect(result.dmText).toContain('₹30,000');
    nothingSent();
    expect(db.messageCreate).not.toHaveBeenCalled();
  });

  it('knows the rule of one post', async () => {
    db.rules.mockResolvedValue([rule(), rule({ id: 'demo', name: 'Demo', postExternalId: 'p7' })]);
    const comment = {
      kind: 'comment',
      platform: 'instagram',
      text: 'price',
      firstMessage: false,
    } as const;
    const ruleUnder = async (postExternalId: string | null) =>
      (await inboxAutoService.preview(owner, { ...comment, postExternalId })).ruleName;
    expect(await ruleUnder('p7')).toBe('Demo');
    expect(await ruleUnder(null)).toBe('Price');
  });
});
