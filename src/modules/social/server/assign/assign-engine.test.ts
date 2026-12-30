import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => {
  const table = () => ({
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    findMany: vi.fn(async () => []),
    updateMany: vi.fn(async () => ({ count: 1 })),
  });
  const client = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    user: table(),
    socialCustomer: table(),
    socialInboxThread: table(),
    whatsAppConversation: table(),
    socialLead: table(),
    socialChatAssignRule: table(),
    socialChatAssignSettings: table(),
  };
  client.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(client));
  return { prisma: client };
});
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: vi.fn() },
}));

import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../notifications/notification.service';
import { assignNew } from './assign-engine';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>> & {
  $transaction: ReturnType<typeof vi.fn>;
};
const alert = vi.mocked(notificationService.create);

const settings = (partial: object = {}) => ({
  autoAssign: true,
  assignCrmChats: false,
  fallbackMemberIds: ['asha', 'ben'],
  fallbackCursor: 0,
  ...partial,
});
const chat = (partial: object = {}) => ({
  organizationId: 'org-a',
  customerId: 'client-a',
  assigneeId: null,
  waId: '919812345678',
  crmNumberId: '',
  contactName: 'Meera',
  adSourceId: null,
  adHeadline: null,
  messages: [{ body: 'Hello' }],
  ...partial,
});
const rule = (partial: object = {}) => ({
  id: 'rule-1',
  active: true,
  cursor: 0,
  channels: [],
  countries: [],
  productWords: [],
  memberIds: ['cara'],
  ...partial,
});
/** Members of client-a with the given rights. */
const team = (rights: Record<string, string[]>) =>
  db.user!.findMany!.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in
      .filter((id) => id in rights)
      .map((id) => ({ id, role: 'MEMBER', clientMemberships: [{ permissions: rights[id] }] }))
  );
const useSettings = (row: object | null) => {
  db.socialChatAssignSettings!.findUnique!.mockResolvedValue(row);
  db.socialChatAssignSettings!.findUniqueOrThrow!.mockResolvedValue(row);
};
const request = { kind: 'whatsapp', id: 'chat-1', customerId: 'client-a' } as const;
const given = () => db.whatsAppConversation!.updateMany!.mock.calls.map(([change]) => change);

beforeEach(() => {
  vi.clearAllMocks();
  useSettings(settings());
  team({ asha: ['inbox', 'leads'], ben: ['inbox'], cara: ['inbox'], dev: ['leads'] });
  db.whatsAppConversation!.findUnique!.mockResolvedValue(chat());
  db.whatsAppConversation!.findMany!.mockResolvedValue([]);
  db.whatsAppConversation!.updateMany!.mockResolvedValue({ count: 1 });
  db.socialLead!.findMany!.mockResolvedValue([]);
  db.socialChatAssignRule!.findMany!.mockResolvedValue([]);
  db.socialCustomer!.findUnique!.mockResolvedValue({ name: 'Aroma' });
});

describe('switched off', () => {
  it.each([
    ['no settings', null],
    ['the switch is off', settings({ autoAssign: false })],
  ])('%s: reads nothing else and writes nothing', async (_name, row) => {
    useSettings(row);
    expect(await assignNew(request)).toEqual({ result: 'kept' });
    expect(db.whatsAppConversation!.findUnique).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('a chat without a client is left alone', async () => {
    await assignNew({ ...request, customerId: null });
    expect(db.socialChatAssignSettings!.findUnique).not.toHaveBeenCalled();
  });
});

describe('who gets it', () => {
  it('the next of the fallback team, who alone is told', async () => {
    useSettings(settings({ fallbackCursor: 1 }));
    expect(await assignNew(request)).toEqual({ result: 'assigned', assigneeId: 'ben' });
    expect(given()).toEqual([
      {
        where: { id: 'chat-1', assigneeId: null },
        data: { assigneeId: 'ben', assignedAt: expect.any(Date) },
      },
    ]);
    expect(db.socialChatAssignSettings!.updateMany).toHaveBeenCalledWith({
      where: { customerId: 'client-a' },
      data: { fallbackCursor: 2 },
    });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toMatchObject({
      type: 'chat_assigned',
      recipientUserId: 'ben',
      customerId: 'client-a',
      email: false,
    });
  });

  it('the team of the rule that fits', async () => {
    db.socialChatAssignRule!.findMany!.mockResolvedValue([rule({ countries: ['IN'] })]);
    expect(await assignNew(request)).toEqual({ result: 'assigned', assigneeId: 'cara' });
    expect(db.socialChatAssignSettings!.updateMany).not.toHaveBeenCalled();
  });

  it('the fallback team when nobody of that rule may open the chat', async () => {
    db.socialChatAssignRule!.findMany!.mockResolvedValue([rule({ memberIds: ['dev'] })]);
    expect(await assignNew(request)).toEqual({ result: 'assigned', assigneeId: 'asha' });
  });

  it('whoever has the lead of the same person, out of turn', async () => {
    db.socialLead!.findMany!.mockResolvedValue([
      { id: 'lead-1', assigneeId: 'ben', assignedAt: new Date() },
    ]);
    expect(await assignNew(request)).toEqual({ result: 'assigned', assigneeId: 'ben' });
    expect(db.socialChatAssignSettings!.updateMany).not.toHaveBeenCalled();
    expect(db.socialLead!.findMany!.mock.calls[0]![0].where).toMatchObject({
      customerId: 'client-a',
    });
  });

  it('the rule looks at what the lead wants, not at their name or address', async () => {
    const lead = (answers: object) => ({
      organizationId: 'org-a',
      customerId: 'client-a',
      assigneeId: null,
      source: 'facebook',
      externalId: '1',
      name: 'Gold Verma',
      email: 'gold@example.com',
      phone: null,
      waId: null,
      payload: { answers: { full_name: 'Gold Verma', 'Your name?': 'Gold Verma', ...answers } },
    });
    db.socialChatAssignRule!.findMany!.mockResolvedValue([
      rule({ productWords: ['gold'], memberIds: ['dev'] }),
    ]);
    const give = () => assignNew({ ...request, kind: 'lead', id: 'lead-1' });
    db.socialLead!.findUnique!.mockResolvedValue(lead({ email: 'gold@example.com' }));
    expect(await give()).toMatchObject({ assigneeId: 'asha' });
    db.socialLead!.findUnique!.mockResolvedValue(lead({ 'What do you want?': 'Gold ring' }));
    expect(await give()).toMatchObject({ assigneeId: 'dev' });
  });

  it('for a lead only someone with the leads right', async () => {
    db.socialLead!.findUnique!.mockResolvedValue({
      organizationId: 'org-a',
      customerId: 'client-a',
      assigneeId: null,
      source: 'facebook',
      externalId: '1',
      name: 'Meera',
      phone: null,
      waId: null,
      payload: {},
    });
    useSettings(settings({ fallbackMemberIds: ['ben', 'dev'] }));
    expect(await assignNew({ ...request, kind: 'lead', id: 'lead-1' })).toEqual({
      result: 'assigned',
      assigneeId: 'dev',
    });
  });
});

describe('an owner', () => {
  it('who can open the chat keeps it, without a lock', async () => {
    db.whatsAppConversation!.findUnique!.mockResolvedValue(chat({ assigneeId: 'ben' }));
    expect(await assignNew(request)).toEqual({ result: 'kept' });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('who lost access is replaced', async () => {
    db.whatsAppConversation!.findUnique!.mockResolvedValue(chat({ assigneeId: 'gone' }));
    expect(await assignNew(request)).toEqual({ result: 'assigned', assigneeId: 'asha' });
    expect(given()[0].where).toEqual({ id: 'chat-1', assigneeId: 'gone' });
  });

  it('picked by hand at the same moment stays, and nobody loses a turn', async () => {
    db.whatsAppConversation!.updateMany!.mockResolvedValue({ count: 0 });
    expect(await assignNew(request)).toEqual({ result: 'kept' });
    expect(db.socialChatAssignSettings!.updateMany).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('chats that the CRM brings', () => {
  beforeEach(() =>
    db.whatsAppConversation!.findUnique!.mockResolvedValue(chat({ crmNumberId: '55' }))
  );

  it('are left to the CRM', async () => {
    expect(await assignNew(request)).toEqual({ result: 'kept' });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('are shared out here when an admin asked for that', async () => {
    useSettings(settings({ assignCrmChats: true }));
    expect((await assignNew(request)).result).toBe('assigned');
  });
});

it('tells the admins, now and then, when nobody can get it', async () => {
  team({});
  expect(await assignNew(request)).toEqual({ result: 'nobody' });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0]![0]).toMatchObject({ adminOnly: true, dedupeHours: 6 });
  expect(alert.mock.calls[0]![0].recipientUserId).toBeUndefined();
});

it('quiet: no alert', async () => {
  await assignNew({ ...request, quiet: true });
  expect(alert).not.toHaveBeenCalled();
});

it('never throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.socialChatAssignSettings!.findUnique!.mockRejectedValue(new Error('no database'));
  expect(await assignNew(request)).toEqual({ result: 'kept' });
});
