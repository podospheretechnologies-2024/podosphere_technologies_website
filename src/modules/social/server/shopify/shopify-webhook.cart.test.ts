import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value }));
vi.mock('../growth/growth-scope', () => ({ workerScope: vi.fn() }));
vi.mock('../growth/shopify.client', () => ({ normalizeShopDomain: (value: string) => value }));
vi.mock('../whatsapp/order-flow-sender', () => ({ orderFlowSender: { sendTemplate: vi.fn() } }));

interface Row {
  [key: string]: unknown;
}
const messages = new Map<string, Row>();
const events = new Map<string, Row>();

function duplicate() {
  return Object.assign(new Error('Unique constraint'), { code: 'P2002' });
}

const flows = ['abandoned_checkout_1', 'abandoned_checkout_2'].map((flowKey) => ({
  id: flowKey,
  flowKey,
  enabled: true,
  templateName: 'cart',
  templateLanguage: 'en',
  delayValue: 45,
  delayUnit: 'minutes',
  onlyIf: {},
  stopIf: {},
  variableMap: {},
}));

const store = {
  id: 'store-1',
  organizationId: 'org-1',
  customerId: 'client-1',
  shopName: 'Shop',
  shopDomain: 'shop.myshopify.com',
  orderFlowsPaused: false,
  clientSecretEncrypted: 'secret',
};

let failNextFlowLoad = false;

/** Matches the few filters the cart code uses: equality and `{ in: [...] }`. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as Row[]).some((part) => matches(row, part));
    if (want && typeof want === 'object' && 'in' in want) {
      return (want as { in: unknown[] }).in.includes(row[key]);
    }
    return row[key] === want;
  });
}

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialShopifyStore: {
      findUnique: async () => store,
      update: async () => store,
    },
    socialWhatsAppOrderFlow: {
      findMany: async () => {
        if (failNextFlowLoad) {
          failNextFlowLoad = false;
          throw new Error('Database went away');
        }
        return flows;
      },
      createMany: async () => ({ count: 0 }),
    },
    whatsAppConversation: { findFirst: async () => null },
    socialWhatsAppOrderMessage: {
      create: async ({ data }: { data: Row }) => {
        const key = String(data.dedupeKey);
        if (messages.has(key)) throw duplicate();
        messages.set(key, { id: key, ...data });
        return messages.get(key);
      },
      findUnique: async ({ where }: { where: { dedupeKey: string } }) =>
        messages.get(where.dedupeKey) ?? null,
      findMany: async () => [],
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = [...messages.values()].filter((row) => matches(row, where));
        rows.forEach((row) => Object.assign(row, data));
        return { count: rows.length };
      },
    },
    socialShopifyWebhookEvent: {
      create: async ({ data }: { data: Row }) => {
        const key = String(data.shopifyWebhookId);
        if (events.has(key)) throw duplicate();
        events.set(key, { processedAt: null, createdAt: new Date(), ...data });
      },
      findUnique: async ({ where }: { where: { shopifyWebhookId: string } }) =>
        events.get(where.shopifyWebhookId) ?? null,
      findMany: async ({ where }: { where: { topic: string } }) =>
        [...events.values()].filter((event) => event.topic === where.topic),
      update: async ({ where, data }: { where: { shopifyWebhookId: string }; data: Row }) =>
        Object.assign(events.get(where.shopifyWebhookId) ?? {}, data),
    },
  },
}));

import { shopifyWebhookService } from './shopify-webhook.service';

function deliver(webhookId: string, topic: string, payload: Row) {
  const rawBody = JSON.stringify(payload);
  return shopifyWebhookService.ingest({
    rawBody,
    shopDomainHeader: store.shopDomain,
    hmacHeader: createHmac('sha256', 'secret').update(rawBody, 'utf8').digest('base64'),
    topicHeader: topic,
    webhookIdHeader: webhookId,
  });
}

const CART = { token: 'cart-1', total_price: '999.00', currency: 'INR' };
const READY = { ...CART, phone: '9876543210', buyer_accepts_marketing: true };
const reminder = () => messages.get('store-1:abandoned_checkout_1:cart-1');

describe('abandoned cart reminders', () => {
  beforeEach(() => {
    messages.clear();
    events.clear();
    failNextFlowLoad = false;
  });

  it('become waiting when a later event has the phone and consent', async () => {
    await deliver('w1', 'checkouts/create', CART);
    expect(reminder()).toMatchObject({ status: 'skipped', statusReason: 'no_phone' });

    await deliver('w2', 'checkouts/update', { ...READY, buyer_accepts_marketing: false });
    expect(reminder()).toMatchObject({ status: 'skipped' });

    await deliver('w3', 'checkouts/update', READY);
    expect(reminder()).toMatchObject({
      status: 'waiting',
      statusReason: null,
      phone: '919876543210',
    });
  });

  it('are never reopened once sent, cancelled or opted out', async () => {
    await deliver('w1', 'checkouts/create', READY);
    for (const state of [
      { status: 'sent', statusReason: null },
      { status: 'cancelled', statusReason: 'order_placed' },
      { status: 'skipped', statusReason: 'stop_reply' },
    ]) {
      Object.assign(reminder() ?? {}, state);
      await deliver(`again-${state.status}-${state.statusReason}`, 'checkouts/update', READY);
      expect(reminder()).toMatchObject(state);
    }
  });

  it('are not reopened after the order was placed', async () => {
    await deliver('w1', 'checkouts/create', CART);
    await deliver('w2', 'orders/create', { id: 1, checkout_token: 'cart-1' });
    await deliver('w3', 'checkouts/update', READY);
    expect(reminder()).toMatchObject({ status: 'cancelled', statusReason: 'order_placed' });
  });

  it('leave other carts alone when an order has only an email', async () => {
    await deliver('w1', 'checkouts/create', READY);
    await deliver('w2', 'orders/create', { id: 1, email: 'someone@example.com' });
    expect(reminder()).toMatchObject({ status: 'waiting' });
  });
});

describe('Shopify webhook retries', () => {
  beforeEach(() => {
    messages.clear();
    events.clear();
  });

  it('process an event again when the first try failed, and only then', async () => {
    failNextFlowLoad = true;
    await expect(deliver('w1', 'checkouts/create', READY)).rejects.toThrow('Database went away');
    expect(messages.size).toBe(0);

    expect(await deliver('w1', 'checkouts/create', READY)).toEqual({
      ok: true,
      topic: 'checkouts/create',
    });
    expect(reminder()).toMatchObject({ status: 'waiting' });

    expect(await deliver('w1', 'checkouts/create', READY)).toMatchObject({ duplicate: true });
  });

  it('do not remind about a cart that became an order in between', async () => {
    failNextFlowLoad = true;
    await expect(deliver('w1', 'checkouts/create', READY)).rejects.toThrow('Database went away');
    await deliver('w2', 'orders/create', { id: 1, checkout_token: 'cart-1' });
    await deliver('w1', 'checkouts/create', READY);
    expect(reminder()).toBeUndefined();
  });
});
