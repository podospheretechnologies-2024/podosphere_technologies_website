import { vi } from 'vitest';
import type { CallCapture, CallPermission } from './whatsapp-call.graph';

/*
 * A small database in memory for the call tests: its updates honour `where`, because every step of a
 * call depends on that. And Meta, which only writes down what it was asked.
 */

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
type Relations = Record<string, (row: Row) => Row | Row[] | null>;

const isPlain = (value: unknown): value is Where =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
const time = (value: unknown) => (value instanceof Date ? value.getTime() : value);

function fits(value: unknown, wanted: unknown): boolean {
  if (!isPlain(wanted)) return time(value ?? null) === time(wanted);
  return Object.entries(wanted).every(([op, by]) => {
    const [a, b] = [time(value ?? null) as number, time(by) as number];
    if (op === 'in') return (by as unknown[]).includes(value);
    if (op === 'notIn') return !(by as unknown[]).includes(value);
    if (op === 'not') return value !== by;
    if (value === null || value === undefined) return false;
    if (op === 'lt') return a < b;
    if (op === 'lte') return a <= b;
    if (op === 'gt') return a > b;
    if (op === 'gte') return a >= b;
    throw new Error(`The test database does not know "${op}"`);
  });
}

function matches(row: Row, where: Where = {}, relations: Relations = {}): boolean {
  return Object.entries(where).every(([key, wanted]) => {
    if (wanted === undefined) return true;
    if (key === 'AND')
      return ([wanted].flat() as Where[]).every((part) => matches(row, part, relations));
    if (key === 'OR') return (wanted as Where[]).some((part) => matches(row, part, relations));
    const relation = relations[key];
    if (relation) {
      const other = relation(row);
      return other !== null && matches(other as Row, wanted as Where);
    }
    return fits(row[key], wanted);
  });
}

let ids = 0;

function table(rows: Row[], relations: Relations = {}, unique?: string) {
  const find = (where?: Where) => rows.filter((row) => matches(row, where, relations));
  const full = (row: Row | undefined) =>
    row
      ? {
          ...row,
          ...Object.fromEntries(Object.entries(relations).map(([name, get]) => [name, get(row)])),
        }
      : null;
  const change = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      row[key] =
        isPlain(value) && 'increment' in value ? Number(row[key]) + Number(value.increment) : value;
    }
    return row;
  };
  return {
    findUnique: async ({ where }: { where: Where }) => full(find(where)[0]),
    findFirst: async ({ where }: { where?: Where } = {}) => full(find(where)[0]),
    findMany: async ({ where }: { where?: Where } = {}) => find(where).map(full),
    count: async ({ where }: { where?: Where } = {}) => find(where).length,
    updateMany: async ({ where, data }: { where?: Where; data: Row }) => {
      const found = find(where);
      for (const row of found) change(row, data);
      return { count: found.length };
    },
    update: async ({ where, data }: { where: Where; data: Row }) => change(find(where)[0], data),
    create: async ({ data }: { data: Row }) => {
      if (unique && data[unique] && rows.some((row) => row[unique] === data[unique])) {
        throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
      }
      const row: Row = { id: `row-${(ids += 1)}`, ...data };
      rows.push(row);
      return row;
    },
  };
}

export const db = {
  calls: [] as Row[],
  rings: [] as Row[],
  chats: [] as Row[],
  users: [] as Row[],
  numbers: [] as Row[],
  crmLinks: [] as Row[],
  assignSettings: [] as Row[],
};

const byId = (rows: Row[], id: unknown) => rows.find((row) => row.id === id) ?? null;

const calls = table(
  db.calls,
  {
    conversation: (row) => byId(db.chats, row.conversationId),
    answeredBy: (row) => byId(db.users, row.answeredById),
    startedBy: (row) => byId(db.users, row.startedById),
    customer: (row) => ({ name: `Client ${String(row.customerId)}` }),
  },
  'metaCallId'
);

export const prismaFake = {
  whatsAppCall: {
    ...calls,
    create: async ({ data: { rings, ...data } }: { data: Row }) => {
      const row = await calls.create({
        data: {
          metaCallId: null,
          answeredById: null,
          answeredAt: null,
          startedById: null,
          remoteSdp: null,
          recordingAsked: false,
          recordingState: null,
          recordingKey: null,
          transcriptAsked: false,
          transcriptState: null,
          transcript: null,
          summaryState: null,
          summary: null,
          nextFetchAt: null,
          fetchTries: 0,
          acceptSentAt: null,
          keepDays: 90,
          ...data,
        },
      });
      for (const ring of (rings as { create: Row[] } | undefined)?.create ?? []) {
        db.rings.push({ id: `ring-${(ids += 1)}`, callId: row.id, state: 'ringing', ...ring });
      }
      return row;
    },
  },
  whatsAppCallRing: table(db.rings, {
    call: (row) => {
      const call = byId(db.calls, row.callId);
      return (
        call && {
          ...call,
          conversation: byId(db.chats, call.conversationId),
          customer: { name: `Client ${String(call.customerId)}` },
        }
      );
    },
  }),
  whatsAppConversation: table(db.chats),
  user: table(db.users),
  socialWhatsAppConnection: table(db.numbers),
  socialPodoCrmWhatsAppSync: table(db.crmLinks),
  socialChatAssignSettings: table(db.assignSettings),
};

/** The chats, as the repository of the inbox changes them. */
export const repositoryFake = {
  upsertConversation: vi.fn(async (input: Row) => {
    const known = db.chats.find(
      (chat) => chat.waId === input.waId && chat.customerId === input.customerId
    );
    if (known) return Object.assign(known, { lastPreview: input.preview });
    const chat = {
      id: `chat-${db.chats.length + 1}`,
      assigneeId: null,
      lastInboundAt: null,
      unreadCount: 0,
      crmNumberId: '',
      organizationId: input.organizationId,
      customerId: input.customerId,
      waId: input.waId,
      contactName: input.contactName,
      lastPreview: input.preview,
    };
    db.chats.push(chat);
    return chat;
  }),
  opensWindow: vi.fn(async (id: string, at: Date) => {
    byId(db.chats, id)!.lastCallAt = at;
  }),
  addMissedCall: vi.fn(async (id: string) => {
    Object.assign(byId(db.chats, id)!, { lastPreview: 'Missed call', unreadCount: 1 });
  }),
  addOutgoingCall: vi.fn(async (id: string) => {
    byId(db.chats, id)!.lastPreview = 'Outgoing call';
  }),
  lastInboundNumber: vi.fn(async () => null),
  lastInboundAt: vi.fn(async (id: string) => byId(db.chats, id)?.lastCallAt ?? null),
  createMessage: vi.fn(async () => ({ id: 'message-1' })),
};

/** What waits for its call; see whatsapp-call.held.ts. */
export const held = new Map<string, string>();
export const heldFake = {
  holdSdp: async (id: string, sdp: string) => void held.set(id, sdp),
  takeSdp: async (id: string) => {
    const sdp = held.get(id) ?? null;
    held.delete(id);
    return sdp;
  },
};

/** What Meta was asked. `answer` can throw for one of them. */
export const meta = {
  asked: [] as { action: string; call_id: string; sdp?: string; keeps?: string[] }[],
  answer: vi.fn<(action: string) => Promise<void>>(async () => undefined),
  permission: { canCall: true, canAsk: false } as CallPermission,
};

const keepsOf = (capture: CallCapture) => {
  const keeps = Object.keys(capture);
  return keeps.length > 0 ? { keeps } : {};
};

export async function fakeStartCall(
  _number: unknown,
  { reference, sdp, capture }: { reference: string; sdp: string; capture: CallCapture }
): Promise<string> {
  meta.asked.push({ action: 'connect', call_id: reference, sdp, ...keepsOf(capture) });
  await meta.answer('connect');
  return 'wacid.ours';
}

export const fakeCallPermission = async () => meta.permission;

export async function fakeCallAction(
  _number: unknown,
  body: { action: string; call_id: string; session?: { sdp: string } } & CallCapture
): Promise<void> {
  const { action, call_id, session, recording, transcription } = body;
  meta.asked.push({
    action,
    call_id,
    ...(session ? { sdp: session.sdp } : {}),
    ...keepsOf({ ...(recording && { recording }), ...(transcription && { transcription }) }),
  });
  await meta.answer(action);
}

export const ORG = 'org-1';
export const CLIENT = 'client-a';
export const NUMBER = 'number-of-a';

const member = (id: string, name: string, permissions: string[]) => ({
  id,
  name,
  organizationId: ORG,
  role: 'MEMBER',
  deletedAt: null,
  clientMemberships: [{ permissions }],
});

export function resetCalls() {
  for (const rows of Object.values(db)) rows.length = 0;
  held.clear();
  meta.asked.length = 0;
  meta.answer.mockReset().mockResolvedValue(undefined);
  meta.permission = { canCall: true, canAsk: false };
  db.users.push(
    { ...member('admin', 'Ada', []), role: 'ADMIN' },
    member('mia', 'Mia', ['inbox']),
    member('noah', 'Noah', ['inbox']),
    member('writer', 'Wim', ['draft'])
  );
  db.numbers.push({
    id: '00000000-0000-4000-8000-000000000001',
    organizationId: ORG,
    customerId: CLIENT,
    phoneNumberId: NUMBER,
    displayPhone: '+00 1',
    accessToken: 'encrypted',
    callsEnabled: true,
    callsWebhookAt: null,
    callsOutbound: false,
    callsRecord: false,
    callsTranscribe: false,
    callsSummarize: false,
    callsRecordPurpose: 'quality',
    callsLanguage: 'en',
    callsKeepDays: 90,
  });
}

export const statusOf = (metaCallId: string) =>
  db.calls.find((call) => call.metaCallId === metaCallId)?.status;
