import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test/' }) }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/mailer', () => {
  const sendNotificationEmail = vi.fn();
  return { sendNotificationEmail, mailer: { isConfigured: vi.fn(), sendNotificationEmail } };
});
vi.mock('../approvals/approval.service', () => ({
  approvalService: {
    generateMagicLink: vi.fn(
      async (id: string) => `https://app.test/api/approver/verify?token=secret-${id}&open=calendar`
    ),
  },
}));
vi.mock('../client-chat/client-chat-alert.service', () => ({
  clientChatAlertService: { alertAgency: vi.fn(), emailClient: vi.fn() },
}));
vi.mock('../client-chat/chat-file.service', () => ({ chatFileService: {} }));
vi.mock('../whatsapp/agency-whatsapp.service', () => ({ agencyWhatsAppService: {} }));

type Row = Record<string, unknown>;

// A small in-memory database, so the tests see which rows are really read and locked.
const { store, prisma } = vi.hoisted(() => {
  const time = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'organization') return true;
      if (want === null || typeof want !== 'object' || want instanceof Date) {
        return time(row[key]) === time(want);
      }
      return time(row[key]) !== time((want as { not: unknown }).not);
    });
  const store: Record<string, Row[]> = {};
  let ids = 0;
  const table = (name: string) => {
    const find = (where?: Row) => store[name]!.filter((row) => matches(row, where));
    const sorted = (rows: Row[], orderBy?: Row) => {
      const [key, direction] = Object.entries(orderBy ?? {})[0] ?? [];
      if (!key) return rows;
      const sign = direction === 'desc' ? -1 : 1;
      return [...rows].sort((a, b) => sign * (Number(time(a[key])) - Number(time(b[key]))));
    };
    return {
      findMany: vi.fn(async ({ where, orderBy }: { where: Row; orderBy?: Row }) =>
        sorted(find(where), orderBy).map((row) => ({ ...row }))
      ),
      findFirst: vi.fn(async ({ where, orderBy }: { where: Row; orderBy?: Row }) => {
        const [row] = sorted(find(where), orderBy);
        return row ? { ...row } : null;
      }),
      count: vi.fn(async ({ where }: { where: Row }) => find(where).length),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const rows = find(where);
        rows.forEach((row) => Object.assign(row, data));
        return { count: rows.length };
      }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) =>
        Object.assign(find(where)[0]!, data)
      ),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: `new-${++ids}`, status: 'pending', emails: 0, chat: false, ...data };
        store[name]!.push(row);
        return row;
      }),
      delete: vi.fn(async ({ where }: { where: Row }) => {
        store[name] = store[name]!.filter((row) => !matches(row, where));
      }),
    };
  };
  const tables = {
    socialCustomer: table('customers'),
    socialPost: table('posts'),
    clientApprover: table('logins'),
    socialApprovalReminder: table('reminders'),
    socialClientMessage: table('messages'),
  };
  const prisma = {
    ...tables,
    $transaction: (work: unknown) =>
      typeof work === 'function' ? work(tables) : Promise.all(work as Promise<unknown>[]),
  };
  return { store, prisma };
});
vi.mock('@/shared/lib/prisma', () => ({ prisma }));

import { logAudit } from '@/shared/server/audit.service';
import { mailer } from '@/shared/server/mailer';
import { clientChatAlertService } from '../client-chat/client-chat-alert.service';
import { approvalReminderService } from './approval-reminder.service';
import { portalApprovalAlertService } from './portal-approval-alert.service';

const send = vi.mocked(mailer.sendNotificationEmail);
const HOUR = 60 * 60 * 1000;
// 14:00 in India.
const NOW = new Date('2026-12-28T08:30:00Z');
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

function customer(id: string, extra: Row = {}): Row {
  return {
    id,
    organizationId: 'org-a',
    name: `Brand ${id}`,
    deletedAt: null,
    portalTabs: { tabs: { chat: 'act' } },
    approvalReminderEnabled: true,
    approvalReminderLastAt: null,
    whatsappApprovalEnabled: false,
    whatsappApprovalLastAt: null,
    organization: { timeZone: 'Asia/Kolkata' },
    ...extra,
  };
}
const post = (customerId: string, group: string, extra: Row = {}): Row => ({
  organizationId: 'org-a',
  customerId,
  group,
  deletedAt: null,
  parentPostId: null,
  state: 'DRAFT',
  approvalStep: 'CLIENT',
  publishDate: later(24 * 7),
  updatedAt: later(-30),
  ...extra,
});
const login = (customerId: string, email: string, extra: Row = {}): Row => ({
  id: `login-${email}`,
  organizationId: 'org-a',
  customerId,
  email,
  passwordHash: 'hash',
  disabledAt: null,
  createdAt: NOW,
  ...extra,
});
const recipients = () => send.mock.calls.map(([mail]) => mail.to);
const run = (now = NOW) => approvalReminderService.run(now);
const a = () => store.customers![0]!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  vi.mocked(mailer.isConfigured).mockReturnValue(true);
  send.mockReset().mockResolvedValue({ ok: true, id: '1' });
  Object.assign(store, {
    customers: [customer('a')],
    // One post for two channels, and one for one.
    posts: [post('a', 'one'), post('a', 'one'), post('a', 'two', { publishDate: later(24 * 9) })],
    logins: [login('a', 'one@client.test')],
    reminders: [],
    messages: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('approval reminders', () => {
  it('emails the login and writes one line in the chat', async () => {
    await expect(run()).resolves.toEqual({ sent: 1 });
    expect(send.mock.calls.map(([mail]) => mail)).toEqual([
      expect.objectContaining({
        to: 'one@client.test',
        subject: '[Client portal] Reminder: 2 posts are waiting for your approval',
        actionUrl: 'https://app.test/portal/content?show=waiting',
      }),
    ]);
    expect(store.messages).toEqual([
      expect.objectContaining({
        organizationId: 'org-a',
        customerId: 'a',
        senderType: 'AGENCY',
        senderName: 'Automatic reminder',
        body: '2 posts are waiting for your approval. The first is planned for Mon 4 Jan, 2:00 pm.\nOpen your calendar: https://app.test/portal/content?show=waiting',
      }),
    ]);
    expect(store.messages![0]).not.toHaveProperty('senderUserId');
    expect(store.reminders).toEqual([
      expect.objectContaining({ status: 'sent', waiting: 2, emails: 1, chat: true }),
    ]);
  });

  it('the chat line does not send the "new message" email', async () => {
    await run();
    expect(store.messages).toHaveLength(1);
    expect(clientChatAlertService.emailClient).not.toHaveBeenCalled();
    expect(clientChatAlertService.alertAgency).not.toHaveBeenCalled();
  });

  it('sends nothing while the switch is off', async () => {
    a().approvalReminderEnabled = false;
    await expect(run()).resolves.toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.messages).toEqual([]);
    expect(store.reminders).toEqual([]);
  });

  it.each([
    ['nothing waits', () => (store.posts = [])],
    ['it is night', () => vi.setSystemTime(later(8))],
    [
      'the client may only look at the calendar',
      () => (a().portalTabs = { tabs: { content: 'view' } }),
    ],
    ['the client has no active login', () => (store.logins![0]!.disabledAt = NOW)],
  ])('sends nothing when %s', async (_why, change) => {
    change();
    await expect(run(new Date())).resolves.toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.messages).toEqual([]);
    expect(a().approvalReminderLastAt).toBeNull();
  });

  it('two runs at once send one reminder', async () => {
    const results = await Promise.all([run(), run(), run()]);
    expect(results.reduce((sum, { sent }) => sum + sent, 0)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.messages).toHaveLength(1);
    expect(store.reminders).toHaveLength(1);
  });

  it('sends once a day and 3 times for the same posts', async () => {
    for (let hour = 0; hour <= 24 * 6; hour += 1) await run(later(hour));
    expect(send).toHaveBeenCalledTimes(3);
    expect(store.reminders!.map((row) => row.createdAt)).toEqual([NOW, later(24), later(48)]);

    store.posts!.push(post('a', 'new', { updatedAt: later(24 * 6) }));
    for (let hour = 24 * 6; hour <= 24 * 7; hour += 1) await run(later(hour));
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('writes to the logins and chat of this client only', async () => {
    store.customers!.push(
      customer('b', { portalTabs: null }),
      customer('off', { approvalReminderEnabled: false }),
      customer('c', { organizationId: 'org-c' })
    );
    store.posts!.push(post('b', 'three'), post('off', 'four'));
    store.logins!.push(
      login('b', 'b@client.test'),
      login('off', 'off@client.test'),
      login('a', 'other-org@client.test', { organizationId: 'org-b' }),
      login('c', 'c@client.test', { organizationId: 'org-c' })
    );
    await run();
    expect(recipients()).toEqual(['one@client.test', 'b@client.test']);
    expect(send.mock.calls[1]![0].body).toContain('for Brand b: 1 post is waiting');
    // The Chat tab is off by default.
    expect(store.messages!.map((row) => row.customerId)).toEqual(['a']);
  });

  it('puts a sign-in link only in the email of a login without a password', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.logins!.push(login('a', 'two@client.test', { passwordHash: null }));
    send.mockResolvedValueOnce({ ok: true, id: '1' });
    send.mockRejectedValueOnce(new Error('refused https://app.test?token=secret-login'));
    await run();
    expect(send.mock.calls.map(([mail]) => mail.actionUrl)).toEqual([
      'https://app.test/portal/content?show=waiting',
      'https://app.test/api/approver/verify?token=secret-login-two@client.test&open=calendar',
    ]);
    expect(send.mock.calls[0]![0].body).not.toContain('signs you in');
    expect(send.mock.calls[1]![0].body).toContain('It works once and expires after 3 days.');
    const written = JSON.stringify([store.messages, store.reminders, log.mock.calls]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(written).not.toContain('secret');
    log.mockRestore();
  });

  it('stops when the client answers or the switch goes off between two messages', async () => {
    store.logins!.push(login('a', 'two@client.test'));
    send.mockImplementationOnce(async () => {
      a().approvalReminderEnabled = false;
      return { ok: true, id: '1' };
    });
    await run();
    expect(recipients()).toEqual(['one@client.test']);
    expect(store.reminders).toEqual([expect.objectContaining({ status: 'sent', emails: 1 })]);
  });

  it('stops when a long run goes on past 7 pm', async () => {
    // 18:59 in India.
    vi.setSystemTime(later(5 - 1 / 60));
    store.logins!.push(login('a', 'two@client.test'));
    store.customers!.push(customer('b'));
    store.posts!.push(post('b', 'three'));
    store.logins!.push(login('b', 'b@client.test'));
    send.mockImplementationOnce(async () => {
      vi.setSystemTime(later(5));
      return { ok: true, id: '1' };
    });
    await expect(approvalReminderService.run()).resolves.toEqual({ sent: 1 });
    expect(recipients()).toEqual(['one@client.test']);
    expect(store.messages!.map((row) => row.customerId)).toEqual(['a']);
    expect(store.customers![1]!.approvalReminderLastAt).toBeNull();
  });

  it('leaves no trace when the client answered right before the first message', async () => {
    prisma.socialApprovalReminder.create.mockImplementationOnce(async ({ data }) => {
      store.posts = [];
      const row = { id: 'claimed', status: 'pending', ...data };
      store.reminders!.push(row);
      return row as never;
    });
    await expect(run()).resolves.toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.messages).toEqual([]);
    expect(store.reminders).toEqual([]);
    expect(a().approvalReminderLastAt).toBeNull();
  });

  it('tries a failed one again a day later, and does not count it', async () => {
    a().portalTabs = null;
    send.mockResolvedValue({ ok: false, error: 'down' });
    await run();
    await run(later(1));
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.reminders).toEqual([expect.objectContaining({ status: 'failed' })]);
    send.mockResolvedValue({ ok: true, id: '1' });
    for (let hour = 2; hour <= 24 * 6; hour += 1) await run(later(hour));
    expect(send).toHaveBeenCalledTimes(4);
  });
});

describe('the switch', () => {
  it('shows what would go out and sends nothing', async () => {
    a().approvalReminderEnabled = false;
    const settings = await approvalReminderService.get('org-a', 'a');
    expect(settings).toMatchObject({
      enabled: false,
      waiting: 2,
      nextAt: NOW.toISOString(),
      problem: null,
      email: true,
      chat: true,
      last: null,
      preview: {
        example: false,
        to: ['one@client.test'],
        subject: '[Client portal] Reminder: 2 posts are waiting for your approval',
        signInNote: null,
      },
    });
    expect(send).not.toHaveBeenCalled();

    await run();
    a().approvalReminderEnabled = true;
    await run();
    const [mail] = send.mock.calls[0]!;
    expect([mail.subject, mail.body]).toEqual([settings.preview.subject, settings.preview.body]);
    expect(store.messages![0]!.body).toBe(settings.preview.chat);
    expect((await approvalReminderService.get('org-a', 'a')).last).toEqual({
      at: NOW.toISOString(),
      emails: 1,
      chat: true,
      status: 'sent',
    });
  });

  it('shows an example while nothing waits', async () => {
    store.posts = [];
    const { preview, nextAt } = await approvalReminderService.get('org-a', 'a');
    expect(preview.example).toBe(true);
    expect(preview.subject).toContain('3 posts are waiting');
    expect(nextAt).toBeNull();
  });

  it('changes this client only, once, and logs it', async () => {
    store.customers!.push(customer('b', { approvalReminderEnabled: false }));
    await approvalReminderService.set('org-a', 'a', false);
    await approvalReminderService.set('org-a', 'a', false);
    expect(a().approvalReminderEnabled).toBe(false);
    expect(logAudit).toHaveBeenCalledTimes(1);
    await expect(approvalReminderService.set('org-b', 'b', true)).rejects.toMatchObject({
      status: 404,
    });
    await expect(approvalReminderService.get('org-b', 'a')).rejects.toMatchObject({ status: 404 });
    expect(store.customers![1]!.approvalReminderEnabled).toBe(false);
  });

  it.each([
    ['on', true],
    ['just turned off', false],
  ])('waits a day after the last message of the WhatsApp switch, now %s', async (_now, on) => {
    Object.assign(a(), {
      approvalReminderEnabled: false,
      whatsappApprovalEnabled: on,
      whatsappApprovalLastAt: later(-3),
    });
    const before = await approvalReminderService.get('org-a', 'a');
    const after = await approvalReminderService.set('org-a', 'a', true);
    expect([before.nextAt, after.nextAt]).toEqual(Array(2).fill(later(21).toISOString()));
    await run();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the email of the WhatsApp reminder switch', () => {
  const remind = () => portalApprovalAlertService.emailApprovers('org-a', 'a', { reminder: true });

  it('still goes out for a client without this reminder', async () => {
    a().approvalReminderEnabled = false;
    await expect(remind()).resolves.toBe(true);
    expect(recipients()).toEqual(['one@client.test']);
  });

  it('is left to this reminder when it is on, or went out today', async () => {
    await expect(remind()).resolves.toBe(false);
    Object.assign(a(), { approvalReminderEnabled: false, approvalReminderLastAt: later(-2) });
    await expect(remind()).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('never holds back the first email when posts are sent to the client', async () => {
    await expect(portalApprovalAlertService.emailApprovers('org-a', 'a')).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
