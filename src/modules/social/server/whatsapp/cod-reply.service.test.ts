import { beforeEach, describe, expect, it, vi } from 'vitest';

const cancel = vi.fn();
const notify = vi.fn();
const lastOutbound = vi.fn();
const cancelOnNo = vi.fn();
interface Row {
  id: string;
  wamid: string;
  customerReply: string | null;
  resultLabel?: string;
  [key: string]: unknown;
}
let rows: Row[] = [];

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
    socialWhatsAppOrderFlow: { findUnique: async () => ({ cancelOnNo: cancelOnNo() }) },
    whatsAppMessage: { findFirst: async () => lastOutbound() },
    socialWhatsAppOrderMessage: {
      findMany: async () => rows.map((row) => ({ ...row })),
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) =>
        Object.assign(rows.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows.find(({ id }) => id === where.id)!;
        if (row.customerReply === data.customerReply) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  },
}));

import { codReplyService } from './cod-reply.service';

const question = (n: number): Row => ({
  id: `m${n}`,
  wamid: `wamid.q${n}`,
  organizationId: 'org-1',
  customerId: 'client-1',
  storeId: 'store-1',
  flowId: 'flow-1',
  orderId: `${n}`,
  orderLabel: `#${n}`,
  customerReply: null,
});
async function reply(body: string, quotedWamid: string | null = null) {
  const found = await codReplyService.find({
    organizationId: 'org-1',
    conversationId: 'chat-1',
    waId: '919999000011',
    body,
    quotedWamid,
    sentAt: new Date(),
  });
  if (found) await codReplyService.apply(found);
  return found;
}

describe('a reply to the COD question', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rows = [question(1)];
    lastOutbound.mockReturnValue({ wamid: 'wamid.q1' });
    cancelOnNo.mockReturnValue(true);
    cancel.mockResolvedValue({ done: true, already: false });
  });

  it('cancels the order on NO and tells the team', async () => {
    await reply('NO');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel.mock.calls[0][1]).toBe('1');
    expect(rows[0]).toMatchObject({ customerReply: 'no', resultLabel: 'Customer said NO: order cancelled' });
    expect(notify.mock.calls[0][0]).toMatchObject({ customerId: 'client-1' });
  });

  it('only alerts the team while the switch is off', async () => {
    cancelOnNo.mockReturnValue(false);
    await reply('no');
    expect(cancel).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].content).toContain('Cancel it in Shopify');
  });

  it('acts once on a repeated NO', async () => {
    await reply('no');
    await reply('no');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('does not cancel when the NO may answer something we wrote later', async () => {
    lastOutbound.mockReturnValue({ wamid: 'wamid.human' });
    await reply('no');
    expect(cancel).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('does not guess between two orders, but follows the one they quoted', async () => {
    rows = [question(2), question(1)];
    lastOutbound.mockReturnValue({ wamid: 'wamid.q2' });
    await reply('no');
    expect(cancel).not.toHaveBeenCalled();
    await reply('no', 'wamid.q1');
    expect(cancel.mock.calls.map((call) => call[1])).toEqual(['1']);
  });

  it('ignores a NO that quotes another message, and any longer text', async () => {
    expect(await reply('no', 'wamid.other')).toBeNull();
    expect(await reply('no problem')).toBeNull();
    expect(rows[0].customerReply).toBeNull();
  });

  it('leaves "cancel" alone to a person, as it also stops messages', async () => {
    await reply('CANCEL');
    expect(cancel).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('records YES without touching the store, and still takes a later NO', async () => {
    await reply('yes');
    expect(rows[0]).toMatchObject({ customerReply: 'yes', resultLabel: 'Customer said YES' });
    expect(notify).not.toHaveBeenCalled();
    await reply('no');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not lose a NO after a YES when an automatic answer came in between', async () => {
    await reply('yes');
    lastOutbound.mockReturnValue({ wamid: 'wamid.auto' });
    await reply('no');
    expect(cancel).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('tells the team why an order was not cancelled', async () => {
    cancel.mockResolvedValue({ done: false, asked: false, reason: 'the order has a payment' });
    await reply('no');
    expect(rows[0].resultLabel).toBe('Customer said NO, not cancelled: the order has a payment');
    expect(notify.mock.calls[0][0].content).toContain('was not cancelled');
  });
});
