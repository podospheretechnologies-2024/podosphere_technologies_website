import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../podocrm/crm-chat-link', () => ({ crmChatLink: async () => null }));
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
    reset: () => {
      db.connections = all();
      db.taken = null;
    },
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
    /** The connection of the .env number, when it is somebody's line. */
    taken: null as { organizationId: string; customerId: string } | null,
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
vi.mock('@/shared/server/mailer', () => ({ mailer: {} }));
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
    socialPodoCrmWhatsAppSync: { findUnique: async () => null },
    socialWhatsAppConnection: {
      findFirst: db.find,
      delete: db.remove,
      findUnique: async () => db.taken,
    },
    user: { findFirst: db.operator },
    socialCustomer: {
      findFirst: async () => ({ whatsappPhone: '+91 98888 88888', whatsappReportEnabled: true }),
    },
    socialWhatsAppAgencyNotify: {
      findUnique: async () => ({ reportTemplate: 'offer', reportLanguage: 'en' }),
    },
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
import { agencyWhatsAppService } from './agency-whatsapp.service';
import { isTemplateRefused, isUnconfirmedSend } from './send-retry';
import { broadcastService, whatsappOnboardingService } from './whatsapp-growth.service';
import { whatsappWebhookService } from './whatsapp-webhook.service';
import { whatsappService } from './whatsapp.service';

const MINUTE = 60_000;
const A = organizationScope('org-1', 'client-a');
const B = organizationScope('org-1', 'client-b');

/** Meta, as far as these calls need it. `reads` and `sends` are what the tests count. */
type Template = { name: string; status: string; body?: string; parameter_format?: string };
let templates: Template[] = [];
/** The same per WhatsApp Business account, where they differ. */
let templatesOf: Record<string, Template[]> = {};
/** Meta checks each template message against its own list. */
let strict = false;
/** What happens to the next sends instead of an answer. */
let noAnswer: (() => Response)[] = [];
/** Meta's list misses the newest change. */
let lagging: Template[] | null = null;
let quality = 'GREEN';
let down = false;
let refuse: number | null = null;
let deadToken: string | null = null;
let reads: string[] = [];
let sends: string[] = [];
let posts: { from: string; to: string; names: string[]; texts: string[] }[] = [];

const json = (body: unknown, status = 200) => Response.json(body, { status });
async function meta(input: URL | string, init: RequestInit = {}) {
  const url = new URL(String(input));
  const path = url.pathname.replace('/v26.0/', '');
  const auth = new Headers(init.headers).get('Authorization') ?? '';
  const token = url.searchParams.get('access_token') ?? auth.replace('Bearer ', '');
  if (init.method === 'POST' && path.endsWith('/messages')) {
    const { to, template } = JSON.parse(String(init.body));
    sends.push(to);
    const from = path.replace('/messages', '');
    const values = (template?.components ?? []).flatMap((part: { type: string }) =>
      part.type === 'body' ? (part as unknown as { parameters: object[] }).parameters : []
    ) as { text: string; parameter_name?: string }[];
    posts.push({
      from,
      to,
      names: values.map((value) => value.parameter_name ?? ''),
      texts: values.map((value) => value.text),
    });
    const unclear = noAnswer.shift();
    if (unclear) return unclear();
    if (strict) {
      const waba = db.connections.find((one) => one.phoneNumberId === from)!.wabaId;
      const real = (templatesOf[waba] ?? templates).find(({ name }) => name === template.name);
      const wanted = [...(real?.body ?? '').matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name);
      const named = real?.parameter_format === 'NAMED';
      const fits = values.every(
        (value, i) => value.parameter_name === (named ? wanted[i] : undefined)
      );
      const code =
        real?.status !== 'APPROVED'
          ? 132015
          : wanted.length !== values.length
            ? 132000
            : fits
              ? null
              : 132012;
      if (code) return json({ error: { message: 'Refused', code } }, 400);
    }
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
    const list = lagging ?? templatesOf[path.split('/')[0]] ?? templates;
    return json({
      data: list.map(({ body, ...one }) => ({
        id: one.name,
        language: 'en',
        category: 'MARKETING',
        components: [{ type: 'BODY', text: body ?? `Hello from ${path}` }],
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
  [posts, templatesOf, strict, noAnswer, lagging] = [[], {}, false, [], null];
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

  it('gives nobody the number of .env while it is the line of a client', async () => {
    Object.assign(env, {
      WHATSAPP_ACCESS_TOKEN: 'env-token',
      WHATSAPP_PHONE_NUMBER_ID: 'env-phone',
      WHATSAPP_WABA_ID: 'env-waba',
    });
    db.operator.mockResolvedValue({ id: 'admin' });
    const operator = organizationScope('org-2', null);
    const status = async () => (await whatsappOnboardingService.getAccountHealth(operator)).status;
    expect(await status()).toBe('CONFIGURED');
    db.taken = { organizationId: 'org-2', customerId: 'client-x' };
    // As with sending: `agencyTemplates` uses the credentials of a send.
    expect(await whatsappService.agencyTemplates('org-2')).toEqual([]);
    expect(await status()).toBe('NOT_CONFIGURED');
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

describe('a template that changed at Meta after its list was saved', () => {
  const person = ['Asha', '+9198', 'a@b.c'];
  /** As the lead flow does it: the values depend on the template. */
  const send = (options = {}) =>
    whatsappService.send(
      A,
      { type: 'template', to: '9198', templateName: 'offer', language: 'en', variables: ['Asha'] },
      {
        valuesFor: ({ variables }) => ({ variables: person.slice(0, variables.length) }),
        ...options,
      }
    );
  const savedFor = async (minutes: number) => {
    templates[0].body = 'Hi {{1}}';
    await whatsappService.overview(A);
    await wait(minutes * MINUTE);
    [reads, strict] = [[], true];
  };

  it('is read once, and the person gets the message with the new values', async () => {
    await savedFor(40);
    templates[0].body = 'Hi {{1}}, is {{2}} your number?';
    expect(await send()).toMatchObject({ messageId: 'wamid-9198' });
    expect(count()).toEqual([1, 2]);
    expect(posts[1].texts).toEqual(['Asha', '+9198']);

    await wait(MINUTE);
    templates[0] = { ...templates[0], body: 'Hi {{first_name}}', parameter_format: 'NAMED' };
    expect(await send({ valuesFor: () => ({ variables: ['Asha'] }) })).toBeTruthy();
    expect(posts.at(-1)).toMatchObject({ names: ['first_name'], texts: ['Asha'] });
    // Our own check saw this one, so Meta was not asked in vain.
    expect(count()).toEqual([2, 3]);
  });

  it('is read once too when our own check refuses it on the old list', async () => {
    await savedFor(40);
    templates[0].body = 'Hi there';
    const input = { type: 'template' as const, to: '9198', templateName: 'offer', language: 'en' };
    expect(await whatsappService.send(A, { ...input, variables: [] })).toBeTruthy();
    expect(count()).toEqual([1, 1]);
    // A list this new is right.
    await expect(whatsappService.send(A, { ...input, variables: ['x'] })).rejects.toThrow(
      'needs 0'
    );
    expect(count()).toEqual([1, 1]);
  });

  it('is sent at most twice, and an old list is read once', async () => {
    await savedFor(40);
    [strict, refuse] = [false, 132007];
    const error = await send().catch((failure: unknown) => failure);
    expect(isTemplateRefused(error)).toBe(true);
    expect(count()).toEqual([1, 2]);
    await expect(send()).rejects.toThrow();
    expect(count()).toEqual([1, 3]);
  });

  it('is never sent again without a clear refusal', async () => {
    await savedFor(40);
    const unclear: (() => Response)[] = [
      () => {
        throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } });
      },
      () => new Response('Bad gateway', { status: 502 }),
      () => json({ error: { message: 'Something went wrong', code: 131000 } }, 500),
      () => new Response('', { status: 200 }),
    ];
    for (const [i, answer] of unclear.entries()) {
      noAnswer = [answer];
      const error = await send().catch((failure: unknown) => failure);
      expect(isUnconfirmedSend(error)).toBe(true);
      expect(count()).toEqual([0, i + 1]);
    }
    // Also not when the second try has no clear answer.
    templates[0].body = 'Hi {{1}} {{2}}';
    noAnswer = [() => json({ error: { message: 'Refused', code: 132000 } }, 400), unclear[1]];
    await expect(send()).rejects.toThrow();
    expect(count()).toEqual([1, unclear.length + 2]);
  });

  it('costs a broadcast to 200 people one read, and everybody gets it once', async () => {
    templates[0] = { ...templates[0], body: 'Hi {{name}}', parameter_format: 'NAMED' };
    await whatsappService.overview(A);
    await wait(40 * MINUTE);
    [reads, strict] = [[], true];
    templates[0].body = 'Hi {{first_name}}';
    const result = await broadcastService.send(A, {
      name: 'Sale',
      templateName: 'offer',
      language: 'en',
      phones: phones(200),
      variables: ['friend'],
      consentAcknowledged: true,
    });
    expect(result).toMatchObject({ sent: 200, total: 200 });
    // The first person was refused once; Meta took one message for each.
    expect(count()).toEqual([1, 201]);
    expect(posts.filter(({ names }) => names[0] === 'first_name')).toHaveLength(200);
  });

  it("goes from the client's number when the agency's copy was paused meanwhile", async () => {
    env.APP_URL = 'https://app.test';
    templates[0].body = 'Report for {{1}}';
    await whatsappService.agencyTemplates('org-1');
    await wait(40 * MINUTE);
    [reads, strict] = [[], true];
    templatesOf['waba-agency'] = [{ ...templates[0], status: 'PAUSED' }];
    templates[0].body = 'Report for {{1}}: {{2}} leads';
    const report = () =>
      agencyWhatsAppService.sendMonthlyReport({
        organizationId: 'org-1',
        customerId: 'client-a',
        clientName: 'Asha Stores',
        title: 'December',
        periodLabel: 'December',
        pdfUrl: '/r.pdf',
        leads: 7,
        spend: null,
        costPerLead: [],
      });
    expect(await report()).toBe('919888888888');
    expect(posts.map(({ from }) => from)).toEqual(['phone-agency', 'phone-a']);
    expect(posts[1].texts).toEqual(['Asha Stores', '7']);

    // Without a clear answer of the agency's number the other one stays quiet.
    templatesOf = {};
    await wait(61 * MINUTE);
    posts = [];
    noAnswer = [() => new Response('', { status: 502 })];
    expect(await report()).toBeNull();
    expect(posts).toHaveLength(1);
  });
});

describe('the first open, with nothing saved', () => {
  const list = () => rows.find((row) => row.kind === 'templates')!;

  it('gives two readers at once the same answer for one call', async () => {
    const both = Promise.all([whatsappService.overview(A), whatsappService.overview(A)]);
    await wait(500);
    const [one, two] = await both;
    expect(two).toMatchObject({ configured: true, number: one.number, templates: one.templates });
    expect(reads).toHaveLength(2);
  });

  it('asks Meta itself after 8 seconds, and the lock of a restart ends after one minute', async () => {
    const stuck = (ms: number) =>
      Object.assign(list(), {
        payload: null,
        readAt: null,
        lockedUntil: new Date(Date.now() + ms),
      });
    await whatsappService.agencyTemplates('org-1');
    stuck(MINUTE);
    reads = [];
    const open = whatsappService.agencyTemplates('org-1');
    await wait(7_500);
    expect(reads).toHaveLength(0);
    await wait(1_000);
    expect(await open).toHaveLength(2);
    expect(reads).toHaveLength(1);

    // The other reader failed: this one asks at once.
    stuck(2_000);
    const next = whatsappService.agencyTemplates('org-1');
    await wait(2_500);
    expect(await next).toHaveLength(2);
    expect(reads).toHaveLength(2);
    expect(list().payload).not.toBeNull();
  });

  it('locks a page read for one minute only', async () => {
    let lock = 0;
    const plain = globalThis.fetch;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      lock = +list().lockedUntil! - Date.now();
      return plain(...args);
    });
    await whatsappService.agencyTemplates('org-1');
    expect(lock).toBe(MINUTE);
  });
});

describe('a dead token', () => {
  it('is marked on the saved numbers of the page, until a read works again', async () => {
    await whatsappService.overview(A);
    await whatsappOnboardingService.messageStats(A);
    await whatsappOnboardingService.getAccountHealth(A);
    await wait(6 * MINUTE);
    deadToken = 'secret-a';
    const all = async (fresh: boolean) => [
      (await whatsappService.overview(A, { fresh })).saved,
      ...(
        await Promise.all([
          whatsappOnboardingService.messageStats(A, { fresh }),
          whatsappOnboardingService.getAccountHealth(A, { fresh }),
        ])
      ).map((answer) => ('saved' in answer ? answer.saved : null)),
    ];
    for (const saved of [...(await all(true)), ...(await all(false))]) {
      expect(saved).toMatchObject({ tokenDead: true });
      expect(saved?.notice).toContain('The WhatsApp token is expired or revoked');
    }
    deadToken = null;
    await wait(6 * MINUTE);
    for (const saved of await all(true)) expect(saved?.tokenDead).toBeUndefined();
  });
});

describe('what ends a saved answer', () => {
  it("shows our own change although Meta's list lags, and Refresh works at once", async () => {
    await whatsappService.overview(A);
    await whatsappService.overview(B);
    lagging = [...templates];
    const names = async (scope = A, fresh = false) =>
      (await whatsappService.overview(scope, { fresh })).templates.map(({ name }) => name);
    const input = { name: 'new', language: 'en', category: 'UTILITY', body: 'Hi {{1}}' };
    await whatsappOnboardingService.createTemplate(A, input);
    expect(await names()).toEqual(['offer', 'draft', 'new']);
    // Client B's number is on the same WhatsApp Business account.
    expect(await names(B)).toContain('new');
    await whatsappOnboardingService.deleteTemplate(A, 'offer');
    expect(await names()).toEqual(['draft', 'new']);

    // Also when Meta cannot be asked right after the change.
    down = true;
    await whatsappOnboardingService.deleteTemplate(A, 'draft');
    expect(await names()).not.toContain('draft');
    down = false;
    lagging = null;
    await wait(6 * MINUTE);
    await whatsappOnboardingService.createTemplate(A, { ...input, name: 'newer' });
    reads = [];
    expect(await names(A, true)).toContain('newer');
    expect(reads).toContain('waba-shared/message_templates');
  });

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
