import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendTemplate = vi.fn();
const createMessage = vi.fn();
const optedOut = vi.fn();
const flow = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value }));
vi.mock('../growth/growth-scope', () => ({ workerScope: vi.fn() }));
vi.mock('../growth/shopify.client', () => ({ normalizeShopDomain: (value: string) => value }));
vi.mock('../whatsapp/order-flow-sender', () => ({
  orderFlowSender: { sendTemplate: (...args: unknown[]) => sendTemplate(...args) },
}));
vi.mock('../whatsapp/order-flow.repository', () => ({
  orderFlowRepository: {
    findStoreByShopDomain: async () => ({
      id: 'store-1',
      organizationId: 'org-1',
      customerId: 'client-1',
      shopName: 'Shop',
      shopDomain: 'shop.myshopify.com',
      orderFlowsPaused: false,
      clientSecretEncrypted: 'secret',
    }),
    ensureFlowsForStore: async () => [flow()],
    createMessage: (...args: unknown[]) => createMessage(...args),
    cancelAbandonedForIdentity: async () => undefined,
    markRecovered: async () => undefined,
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialShopifyStore: { update: async () => ({}) },
    whatsAppConversation: { findFirst: (...args: unknown[]) => optedOut(...args) },
    socialWhatsAppOrderMessage: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    socialShopifyWebhookEvent: {
      create: async () => ({}),
      findUnique: async () => null,
      findMany: async () => [],
      update: async () => ({}),
    },
  },
}));

import { shopifyWebhookService } from './shopify-webhook.service';

function placeOrder() {
  const rawBody = JSON.stringify({
    id: 7,
    phone: '9876543210',
    financial_status: 'paid',
    payment_gateway_names: ['razorpay'],
    customer: { first_name: 'Asha' },
  });
  return shopifyWebhookService.ingest({
    rawBody,
    shopDomainHeader: 'shop.myshopify.com',
    hmacHeader: createHmac('sha256', 'secret').update(rawBody, 'utf8').digest('base64'),
    topicHeader: 'orders/create',
    webhookIdHeader: 'w1',
  });
}
const orderFlow = (over = {}) => ({
  id: 'flow-1',
  flowKey: 'order_confirmed_prepaid',
  enabled: true,
  templateName: 'order_ok',
  templateLanguage: 'en',
  delayValue: null,
  delayUnit: null,
  onlyIf: {},
  stopIf: null,
  variableMap: null,
  ...over,
});

describe('the message for a new order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendTemplate.mockResolvedValue({ ok: true });
    createMessage.mockImplementation(async (data) => ({ id: 'message-1', ...data }));
    optedOut.mockResolvedValue(null);
  });

  it('has no values when the saved template has no blanks', async () => {
    flow.mockReturnValue(orderFlow({ variableMap: {} }));
    await placeOrder();
    expect(sendTemplate.mock.calls[0][0].variables).toEqual([]);
  });

  it('has the name when the blanks were never set up', async () => {
    flow.mockReturnValue(orderFlow());
    await placeOrder();
    expect(sendTemplate.mock.calls[0][0].variables).toEqual(['Asha']);
  });

  it('stays away from someone who wrote STOP, unless that box is not ticked', async () => {
    optedOut.mockResolvedValue({ id: 'chat-1' });
    flow.mockReturnValue(orderFlow());
    await placeOrder();
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(createMessage.mock.calls[0][0]).toMatchObject({
      status: 'skipped',
      statusReason: 'stop_reply',
    });

    flow.mockReturnValue(orderFlow({ stopIf: { onStopReply: false } }));
    await placeOrder();
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
});
