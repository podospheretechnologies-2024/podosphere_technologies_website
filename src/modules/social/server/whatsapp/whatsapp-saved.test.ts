import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
const { env, table, rows, later, db } = await vi.hoisted(async () => {
  const { fakeSavedAnswers } = await import('../saved-answers/saved-answer.fake');
  const { rows, table } = fakeSavedAnswers();
  const row = (id: string, customerId: string | null, wabaId: string, org = 'org-1') => ({
    id: `conn-${id}`,
    organizationId: org,
    customerId,
    wabaId,
    phoneNumberId: `phone-${id}`,
    displayPhone: `+91 ${id}`,
    accessToken: `secret-${id}`,
  });
  const all = () => [
    row('agency', null, 'waba-agency'),
    row('a', 'client-a', 'waba-shared'),
    row('b', 'client-b', 'waba-shared'),
  ];
  type Where = { organizationId?: string; customerId?: null | { in: string[] } };
  const db = {
    connections: all(),
    reset: () => void (db.connections = all()),
    find: async ({ where }: { where: Where }) =>
      db.connections.find(
        (one) =>
          one.organizationId === where.organizationId &&
          (where.customerId === undefined ||
            (where.customerId === null
              ? one.customerId === null
              : where.customerId.in.includes(one.customerId ?? '')))
      ) ?? null,
    remove: async ({ where }: { where: { id: string } }) => {
      db.connections = db.connections.filter((one) => one.id !== where.id);
    },
    operator: vi.fn(),
    recipient: vi.fn(),
  };
  const env: Record<string, string> = { META_GRAPH_VERSION: 'v26.0' };
  const jobs: (() => Promise<void>)[] = [];
  return { env, rows, table, later: jobs, db };
});
vi.mock('next/server', () => ({ after: (run: () => Promise<void>) => void later.push(run) }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({
  podoCrmWhatsAppSyncService: { echoOutbound: vi.fn() },
}));
vi.mock('./auto-reply.service', () => ({ autoReplyService: {} }));
vi.mock('./lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('./order-flow.repository', () => ({ orderFlowRepository: {} }));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: {} }));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    upsertConversation: async () => ({ id: 'chat-1' }),
    createMessage: async () => ({ id: 'message-1' }),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialSavedAnswer: {
      ...table,
      update: ({ where, data }: { where: { provider_accountId_kind_key: object }; data: object }) =>
        table.updateMany({ where: { ...where.provider_accountId_kind_key }, data }),
    },
    socialWhatsAppConnection: {
      findFirst: db.find,
      delete: db.remove,
      findUnique: async () => null,
    },
    user: { findFirst: db.operator },
    whatsAppConversation: { findMany: async () => [] },
    whatsAppBroadcast: {
      create: async ({ data }: { data: { recipients: { create: { phone: string }[] } } }) => ({
        ...data,
        id: 'broadcast-1',
        recipients: data.recipients.create.map((one, i) => ({
          status: 'pending',
          ...one,
          id: `${i}`,
        })),
      }),
      update: async () => ({}),
    },
    whatsAppBroadcastRecipient: { update: db.recipient },
  },
}));

import { organizationScope } from '@/shared/server/client-scope';
import { broadcastService, whatsappOnboardingService } from './whatsapp-growth.service';
import { whatsappWebhookService } from './whatsapp-webhook.service';
import { whatsappService } from './whatsapp.service';

const MINUTE = 60_000;
const A = organizationScope('org-1', 'client-a');
const B = organizationScope('org-1', 'client-b');

/** Meta, as far as these calls need it. `reads` and `sends` are what the tests count. */
let templates: { name: string; status: string }[] = [];
let quality = 'GREEN';
let down = false;
let refuse: number | null = null;
let deadToken: string | null = null;
let reads: string[] = [];
let sends: string[] = [];

const json = (body: unknown, status = 200) => Response.json(body, { status });
async function meta(input: URL | string, init: RequestInit = {}) {
  const url = new URL(String(input));
  const path = url.pathname.replace('/v26.0/', '');
  const auth = new Headers(init.headers).get('Authorization') ?? '';
  const token = url.searchParams.get('access_token') ?? auth.replace('Bearer ', '');
  if (init.method === 'POST' && path.endsWith('/messages')) {
    const { to } = JSON.parse(String(init.body));
    sends.push(to);
    if (refuse) return json({ error: { message: 'No such template', code: refuse } }, 404);
    return json({ messages: [{ id: `wamid-${to}` }] });
  }
  if (init.method === 'POST') {
    templates.push({ name: JSON.parse(String(init.body)).name, status: 'PENDING' });
    return json({ id: '9', status: 'PENDING' });
  }
  if (init.method === 'DELETE') {
    templates = templates.filter((one) => one.name !== url.searchParams.get('name'));
    return json({ success: true });
  }
  reads.push(path);
  if (down) throw new TypeError('fetch failed');
  if (token === deadToken) {
    return json({ error: { message: `Expired access_token=${token}`, code: 190 } }, 401);
  }
  if (path.endsWith('/message_templates')) {
    return json({
      data: templates.map((one) => ({
        id: one.name,
        language: 'en',
        category: 'MARKETING',
        components: [{ type: 'BODY', text: `Hello from ${path}` }],
        ...one,
      })),
      paging: { next: `https://graph.facebook.com/x?access_token=${token}` },
    });
  }
  const fields = url.searchParams.get('fields') ?? '';
  if (fields.startsWith('analytics')) {
    return json({ analytics: { data_points: [{ start: 1, sent: 5, delivered: 4 }] } });
  }
  if (fields.startsWith('business_verification')) {
    return json({ business_verification_status: 'VERIFIED', message_template_namespace: 'ns' });
  }
  return json({
    id: path,
    display_phone_number: `+${path}`,
    verified_name: 'Shop',
    quality_rating: quality,
  });
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function afterResponse() {
  for (const run of later.splice(0)) await run();
}
const count = () => [reads.length, sends.length];
const phones = (n: number) => Array.from({ length: n }, (_, i) => `9198${10_000_000 + i}`);
const broadcast = (n = 200, templateName = 'offer') =>
  broadcastService.send(A, {
    name: 'Sale',
    templateName,
    language: 'en',
    phones: phones(n),
    variables: [],
    consentAcknowledged: true,
  });
const change = (id: string, field: string) =>
  whatsappWebhookService.ingest({
    object: 'whatsapp_business_account',
    entry: [{ id, changes: [{ field, value: {} }] }],
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-29T06:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(meta));
  rows.length = 0;
  later.length = 0;
  db.reset();
  db.recipient.mockReset();
  db.operator.mockReset().mockResolvedValue(null);
  for (const key of Object.keys(env)) if (key.startsWith('WHATSAPP')) delete env[key];
  templates = [
    { name: 'offer', status: 'APPROVED' },
    { name: 'draft', status: 'PENDING' },
  ];
  [quality, down, refuse, deadToken] = ['GREEN', false, null, null];
  [reads, sends] = [[], []];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the WhatsApp page', () => {
  const open = async () => {
    const [overview, agency, health, stats] = await Promise.all([
      whatsappService.overview(A),
      whatsappService.agencyTemplates('org-1'),
      whatsappOnboardingService.getAccountHealth(A),
      whatsappOnboardingService.messageStats(A),
    ]);
    return { overview, agency, health, stats };
  };

  it('asks Meta five times on the first open and not on the next ones', async () => {
    const first = await open();
    expect(reads).toHaveLength(5);
    expect(first.overview.number?.qualityRating).toBe('GREEN');
    expect(first.health).toMatchObject({ status: 'CONFIGURED', verificationStatus: 'VERIFIED' });
    expect(first.stats).toMatchObject({ status: 'OK', days: 30, sent: 5, delivered: 4 });

    await wait(59 * MINUTE);
    const next = await open();
    await afterResponse();
    expect(reads).toHaveLength(5);
    expect(next.overview.templates).toEqual(first.overview.templates);
    expect(next.overview.saved?.readAt).toBe('2026-12-29T06:00:00.000Z');
  });

  it('shows an old answer at once, and a failure keeps it', async () => {
    await open();
    await wait(2 * 60 * MINUTE);
    down = true;
    const old = await open();
    expect(old.overview.templates).toHaveLength(2);
    expect(old.overview.saved?.refreshing).toBe(true);
    expect(reads).toHaveLength(5);
    await afterResponse();
    // Number, two template lists and the totals; the account health holds six hours.
    expect(reads).toHaveLength(9);
    const next = await open();
    expect(next.stats).toMatchObject({ status: 'OK', sent: 5 });
    expect(next.overview.saved?.notice).toContain('saved numbers');
  });

  it('asks again on Refresh, once in five minutes', async () => {
    await whatsappService.overview(A);
    await wait(6 * MINUTE);
    quality = 'RED';
    const fresh = await whatsappService.overview(A, { fresh: true });
    expect(fresh.number?.qualityRating).toBe('RED');
    expect(reads).toHaveLength(4);
    await whatsappService.overview(A, { fresh: true });
    expect(reads).toHaveLength(4);
  });

  it('saves no token, also not in a reason', async () => {
    await open();
    await wait(6 * MINUTE);
    deadToken = 'secret-a';
    await whatsappOnboardingService.messageStats(A, { fresh: true });
    await whatsappService.overview(A, { fresh: true });
    expect(rows.some((row) => row.lastError)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('secret-');
    const { data } = await whatsappOnboardingService.listTemplates(A);
    expect(JSON.stringify(data)).not.toContain('secret-');
  });
});

describe('who gets a saved answer', () => {
  it('never another client, also not on the same WhatsApp Business account', async () => {
    await whatsappService.overview(A);
    await whatsappOnboardingService.messageStats(A);
    deadToken = 'secret-b';
    // Client B's own connection cannot read, so B gets nothing instead of A's answer.
    await expect(whatsappService.overview(B)).rejects.toMatchObject({ status: 503 });
    expect(await whatsappOnboardingService.messageStats(B)).toMatchObject({ status: 'ERROR' });

    const before = reads.length;
    const none = organizationScope('org-1', 'client-c');
    expect(await whatsappService.overview(none)).toMatchObject({
      configured: false,
      templates: [],
    });
    expect(await whatsappService.templates(none)).toEqual([]);
    expect(await whatsappService.templates(organizationScope('org-2', null))).toEqual([]);
    expect(reads).toHaveLength(before);
  });

  it('gives the account of .env only to the workspace that runs the server', async () => {
    Object.assign(env, {
      WHATSAPP_ACCESS_TOKEN: 'env-token',
      WHATSAPP_PHONE_NUMBER_ID: 'env-phone',
      WHATSAPP_WABA_ID: 'env-waba',
    });
    const stranger = organizationScope('org-2', null);
    expect(await whatsappOnboardingService.getAccountHealth(stranger)).toEqual({
      status: 'NOT_CONFIGURED',
    });
    await expect(whatsappOnboardingService.listTemplates(stranger)).rejects.toThrow('configured');
    await expect(whatsappOnboardingService.deleteTemplate(stranger, 'offer')).rejects.toThrow();
    expect(await whatsappService.agencyTemplates('org-2')).toEqual([]);
    expect(reads).toEqual([]);

    db.operator.mockResolvedValue({ id: 'admin' });
    expect(await whatsappService.agencyTemplates('org-2')).toHaveLength(2);
    expect(rows[0]).toMatchObject({ accountId: 'env-phone', key: 'env-waba' });
  });

  it('forgets a number that is disconnected', async () => {
    await whatsappService.overview(A);
    await whatsappOnboardingService.disconnect(A);
    expect(rows).toEqual([]);
  });
});

describe('sending a template', () => {
  it('reads the templates once for 200 people, and not again within the hour', async () => {
    expect(await broadcast()).toMatchObject({ sent: 200, total: 200 });
    // It was 200 reads before.
    expect(count()).toEqual([1, 200]);
    expect(new Set(sends).size).toBe(200);
    await wait(50 * MINUTE);
    await broadcast();
    expect(count()).toEqual([1, 400]);
  });

  it('sends nothing with a template that is not approved, and asks once', async () => {
    expect(await broadcast(200, 'draft')).toMatchObject({ sent: 0 });
    expect(count()).toEqual([1, 0]);
    expect(db.recipient.mock.calls[0][0].data.error).toContain('not approved');
  });

  it('asks once more when the saved list does not have the template as approved', async () => {
    await whatsappService.overview(A);
    await wait(5 * MINUTE);
    templates[1].status = 'APPROVED';
    reads = [];
    expect(await broadcast(200, 'draft')).toMatchObject({ sent: 200 });
    expect(count()).toEqual([1, 200]);
  });

  it('sends nothing on an old list while Meta cannot be asked', async () => {
    await whatsappService.overview(A);
    down = true;
    await wait(59 * MINUTE);
    expect(await broadcast(3)).toMatchObject({ sent: 3 });
    await wait(2 * MINUTE);
    expect(await broadcast(3)).toMatchObject({ sent: 0 });
    expect(sends).toHaveLength(3);
  });

  it('sends to nobody twice after a refusal, and reads the list again', async () => {
    await whatsappService.overview(A);
    await wait(10 * MINUTE);
    reads = [];
    refuse = 132001;
    templates[0].status = 'PAUSED';
    expect(await broadcast()).toMatchObject({ sent: 0 });
    // The first person is refused by Meta; the new list then stops the other 199.
    expect(count()).toEqual([1, 1]);
  });

  it('does not read again and again when Meta refuses what its own list approves', async () => {
    refuse = 132001;
    await broadcast();
    expect(count()).toEqual([1, 200]);
    expect(new Set(sends).size).toBe(200);
  });

  it('reads by itself while somebody else holds the lock', async () => {
    await whatsappService.overview(A);
    Object.assign(
      rows.find((row) => row.kind === 'templates')!,
      {
        payload: null,
        readAt: null,
        lockedUntil: new Date(Date.now() + MINUTE),
      }
    );
    expect(await broadcast(1)).toMatchObject({ sent: 1 });
  });
});

describe('what ends a saved answer', () => {
  it('a new or deleted template: the new list is there at once', async () => {
    await whatsappService.overview(A);
    await whatsappOnboardingService.createTemplate(A, {
      name: 'new',
      language: 'en',
      category: 'UTILITY',
      body: 'Hi',
    });
    reads = [];
    const names = async () => (await whatsappService.overview(A)).templates.map(({ name }) => name);
    expect(await names()).toContain('new');
    await whatsappOnboardingService.deleteTemplate(A, 'offer');
    expect(await names()).not.toContain('offer');
    expect(reads).toHaveLength(1);
  });

  it('a webhook about a template or the number, only for that account', async () => {
    await whatsappService.overview(A);
    await whatsappService.agencyTemplates('org-1');
    reads = [];

    await change('waba-shared', 'message_template_status_update');
    templates[1].status = 'APPROVED';
    await whatsappService.agencyTemplates('org-1');
    expect(later).toHaveLength(0);
    expect((await whatsappService.overview(A)).saved).toMatchObject({
      readAt: null,
      refreshing: true,
    });
    await afterResponse();
    expect(reads).toEqual(['waba-shared/message_templates']);
    const next = await whatsappService.overview(A);
    expect(next.templates.filter(({ status }) => status === 'APPROVED')).toHaveLength(2);

    quality = 'RED';
    await change('waba-shared', 'phone_number_quality_update');
    await whatsappService.overview(A);
    await afterResponse();
    expect(reads.slice(1)).toEqual(['phone-a']);
    expect((await whatsappService.overview(A)).number?.qualityRating).toBe('RED');
  });
});
