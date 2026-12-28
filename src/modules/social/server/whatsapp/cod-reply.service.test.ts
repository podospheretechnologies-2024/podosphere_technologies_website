import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { id: string };
const db = { orders: [] as Row[], chat: [] as Row[], flow: { cancelOnNo: true } };
const cancel = vi.fn();
const notify = vi.fn();

const RULES: Record<string, (value: never, limit: never) => boolean> = {
  not: (value, limit) => value !== limit,
  in: (value, limit) => (limit as unknown[]).includes(value),
  gte: (value, limit) => value !== null && value >= limit,
  lte: (value, limit) => value !== null && value <= limit,
  gt: (value, limit) => value !== null && value > limit,
};
/** The few Prisma filters the service uses. */
function fits(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'NOT') return !fits(row, want as Record<string, unknown>);
    if (key === 'OR') return (want as Record<string, unknown>[]).some((part) => fits(row, part));
    const value = row[key] ?? null;
    if (value instanceof Date && want instanceof Date) return value.getTime() === want.getTime();
    if (want === null || typeof want !== 'object') return value === want;
    return Object.entries(want).every(([rule, limit]) =>
      RULES[rule] ? RULES[rule](value as never, limit as never) : (value as Row)?.[rule] === limit
    );
  });
}
type Query = { where: Record<string, unknown>; data?: object; orderBy?: Record<string, 'asc' | 'desc'> };
const table = (rows: () => Row[]) => ({
  findMany: async ({ where, orderBy = {} }: Query) => {
    const [[key, way] = ['id', 'asc']] = Object.entries(orderBy);
    return rows()
      .filter((row) => fits(row, where))
      .sort((a, b) => (Number(a[key]) - Number(b[key])) * (way === 'desc' ? -1 : 1))
      .map((row) => ({ ...row, flow: db.flow }));
  },
  async findFirst(query: Query) {
    return (await this.findMany(query))[0] ?? null;
  },
  async findUnique(query: Query) {
    return this.findFirst(query);
  },
  updateMany: async ({ where, data }: Query) => {
    const found = rows().filter((row) => fits(row, where));
    found.forEach((row) => Object.assign(row, data));
    return { count: found.length };
  },
  async update(query: Query) {
    return this.updateMany(query);
  },
});

vi.mock('server-only', () => ({}));
vi.mock('../growth/shopify-order-cancel', () => ({
  cancelUnshippedCodOrder: (...args: unknown[]) => cancel(...args),
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: (...args: unknown[]) => notify(...args) },
}));
vi.mock('../notifications/post-reference', () => ({
  aboutClient: (client: string, text: string) => `${client}: ${text}`,
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findUnique: async () => ({ name: 'Test client' }) },
    socialShopifyStore: { findUnique: async () => ({ id: 'store-1' }) },
    socialWhatsAppOrderFlow: { findUnique: async () => ({ ...db.flow }) },
    get whatsAppMessage() {
      return table(() => db.chat);
    },
    get socialWhatsAppOrderMessage() {
      return table(() => db.orders);
    },
  },
}));

import { codReplyService } from './cod-reply.service';

const T0 = Date.parse('2026-12-28T10:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const PHONE = '919999000011';

function ask(n: number, seconds: number, number = 'number-A') {
  db.orders.push({
    id: `m${n}`,
    wamid: `q${n}`,
    organizationId: 'org-1',
    customerId: 'client-1',
    storeId: 'store-1',
    flowId: 'flow-1',
    flowKey: 'order_confirmed_cod',
    phone: PHONE,
    orderId: `${n}`,
    orderLabel: `#${n}`,
    status: 'delivered',
    sentAt: at(seconds),
    customerReply: null,
    repliedAt: null,
    replyHandledAt: null,
  });
  write('outbound', seconds, 'Reply YES or NO', `q${n}`, number);
}
function write(direction: string, seconds: number, body: string, wamid = `w${seconds}`, number = 'number-A') {
  db.chat.push({
    id: wamid,
    wamid,
    organizationId: 'org-1',
    conversationId: 'chat-1',
    direction,
    body,
    phoneNumberId: number,
    timestamp: at(seconds),
    type: 'text',
    createdAt: at(seconds),
  });
}
/** Stores the chat message, then records it, as the webhook does. */
async function says(body: string, seconds: number, over: { quoted?: string; number?: string; button?: boolean; arrived?: number } = {}) {
  const number = over.number ?? 'number-A';
  const wamid = `in${seconds}-${body}`;
  write('inbound', seconds, body, wamid, number);
  Object.assign(db.chat.at(-1)!, {
    type: over.button ? 'button' : 'text',
    createdAt: at(over.arrived ?? seconds),
  });
  await codReplyService.record({
    organizationId: 'org-1',
    conversationId: 'chat-1',
    waId: PHONE,
    wamid,
    body,
    pressedButton: over.button ?? false,
    quotedWamid: over.quoted ?? null,
    phoneNumberId: number,
    sentAt: at(seconds),
  });
}
const worker = (seconds: number) => codReplyService.handleRecorded(at(seconds));
const cancelled = () => cancel.mock.calls.map((call) => call[1]);
const alerts = () => notify.mock.calls.map(([input]) => input.content as string);
const order = (n: number) => db.orders.find((row) => row.id === `m${n}`)!;

describe('a reply to the COD question', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    notify.mockReset();
    db.orders = [];
    db.chat = [];
    db.flow = { cancelOnNo: true };
    cancel.mockResolvedValue({ done: true, already: false });
  });

  it('cancels a minute after a plain NO, once, and tells the team', async () => {
    ask(1, 0);
    await says('NO', 60);
    await worker(90);
    expect(cancelled()).toEqual([]);
    await worker(121);
    await says('no', 130);
    await worker(300);
    expect(cancelled()).toEqual(['1']);
    expect(alerts()).toEqual([expect.stringContaining('It is cancelled in Shopify')]);
    expect(order(1).resultLabel).toBe('Customer said NO: order cancelled');
  });

  it('only alerts the team while the switch is off', async () => {
    db.flow.cancelOnNo = false;
    ask(1, 0);
    await says('NO', 60);
    await worker(121);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toEqual([expect.stringContaining('Cancel it in Shopify before it ships')]);
  });

  it('does not cancel when YES or anything else follows the NO', async () => {
    ask(1, 0);
    await says('no', 60);
    await says('yes', 70);
    await worker(200);
    expect(alerts()).toEqual([]);

    await says('no', 210);
    await says('sorry, wrong button', 220);
    await worker(300);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toEqual([expect.stringContaining('then wrote more')]);
  });

  it('lets the newer message win when webhooks arrive in the wrong order', async () => {
    ask(1, 0);
    await says('yes', 70);
    await says('no', 60);
    await worker(200);
    expect(order(1).customerReply).toBe('yes');
    expect(cancelled()).toEqual([]);
  });

  it('does not take an older NO as the answer to a later question', async () => {
    ask(1, 0);
    await says('no', -30);
    await worker(200);
    expect(cancelled()).toEqual([]);
  });

  it('is not sure when we wrote something else in between, or another number asked', async () => {
    ask(1, 0);
    write('outbound', 30, 'Shall we call you?');
    await says('no', 60);
    await worker(200);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toEqual([expect.stringContaining('may have said NO')]);

    db.orders = [];
    db.chat = [];
    notify.mockClear();
    write('outbound', -10, 'Shall we book tomorrow?', 'other', 'number-B');
    ask(2, 0, 'number-A');
    await says('no', 60, { number: 'number-B' });
    await worker(200);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toHaveLength(1);
  });

  it('does not guess between two orders, but follows the one they quote', async () => {
    ask(1, 0);
    ask(2, 10);
    await says('no', 60);
    await worker(200);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toHaveLength(1);
    await says('no', 210, { quoted: 'q2' });
    await worker(300);
    expect(cancelled()).toEqual(['2']);
  });

  it('ignores a NO that quotes another message, and keeps an old question for a person', async () => {
    ask(1, 0);
    await says('no', 60, { quoted: 'something-else' });
    expect(order(1).customerReply).toBeNull();
    const fiveDays = 5 * 86_400;
    await says('no', fiveDays, { quoted: 'q1' });
    await worker(fiveDays + 100);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toHaveLength(1);
  });

  it('trusts a "No, cancel" button, and leaves the same words typed to a person', async () => {
    ask(1, 0);
    await says('No, cancel', 60, { quoted: 'q1', button: true });
    await worker(200);
    expect(cancelled()).toEqual(['1']);

    ask(2, 300);
    await says('no cancel order', 360, { quoted: 'q2' });
    await worker(500);
    expect(cancelled()).toEqual(['1']);
    expect(alerts()).toHaveLength(2);
  });

  it('tells the team when YES comes after they heard about the NO', async () => {
    db.flow.cancelOnNo = false;
    ask(1, 0);
    await says('no', 60);
    await worker(200);
    await says('yes', 210);
    await worker(300);
    expect(alerts()[1]).toContain('first said NO and now says YES');
  });

  it('tries again when the alert could not be saved, and gives the reason when nothing was cancelled', async () => {
    cancel.mockResolvedValue({ done: false, asked: false, reason: 'the order has a payment' });
    notify.mockRejectedValueOnce(new Error('database away'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ask(1, 0);
    await says('no', 60);
    await worker(130);
    expect(order(1).replyHandledAt).toBeNull();
    await worker(190);
    expect(alerts()[1]).toContain('was not cancelled: the order has a payment');
    expect(order(1).resultLabel).toBe('Customer said NO, not cancelled: the order has a payment');
    await worker(250);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('never cancels on a NO that reached us late', async () => {
    ask(1, 0);
    await says('no', 60, { arrived: 700 });
    await worker(700);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toEqual([expect.stringContaining('reached us late')]);

    ask(2, 1000);
    await says('no', 1060);
    await worker(1060 + 3 * 86_400);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toHaveLength(2);
  });

  it('gives a slightly late NO its full minute', async () => {
    ask(1, 0);
    await says('no', 60, { arrived: 130 });
    await worker(140);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toEqual([]);
    await worker(191);
    expect(cancelled()).toEqual(['1']);
  });

  it('sees what they wrote in the same second, in either order', async () => {
    ask(1, 0);
    await says('NO', 60);
    await says('sorry wrong button', 60);
    await worker(200);
    ask(2, 300);
    await says('YES', 360);
    await says('NO', 360);
    await worker(500);
    expect(cancelled()).toEqual([]);
    expect(alerts()).toHaveLength(2);
  });

  it('asks again right before the cancel', async () => {
    ask(1, 0);
    await says('no', 60);
    cancel.mockImplementationOnce(async (_store, _id, stillWanted) => {
      write('inbound', 125, 'sorry, wrong button');
      return { done: false, asked: false, reason: '', stopped: !(await stillWanted()) };
    });
    await worker(130);
    await worker(190);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([expect.stringContaining('then wrote more')]);
  });

  it('passes on a YES after our own message, and one that comes while the team is being told', async () => {
    db.flow.cancelOnNo = false;
    ask(1, 0);
    await says('no', 60);
    write('outbound', 61, 'Thanks, we will look at it');
    await worker(130);
    await says('yes', 140);
    await worker(210);
    expect(alerts()[1]).toContain('now says YES');

    db.orders = [];
    notify.mockReset();
    ask(2, 300);
    await says('no', 360);
    notify.mockImplementationOnce(() => says('yes', 425));
    await worker(425);
    await worker(500);
    expect(alerts()[1]).toContain('now says YES');
  });

  it('gives a second unclear message its own alert, and a repeated delivery none', async () => {
    ask(1, 0);
    await says('no problem', 60);
    await worker(130);
    await says('nahi chahiye', 200);
    await worker(270);
    await says('nahi chahiye', 200);
    await worker(400);
    expect(alerts()).toHaveLength(2);
  });

  it('takes two taps on the button as one NO', async () => {
    ask(1, 0);
    await says('No, cancel', 60, { quoted: 'q1', button: true });
    await says('No, cancel', 62, { quoted: 'q1', button: true });
    await worker(200);
    expect(cancelled()).toEqual(['1']);
  });
});
