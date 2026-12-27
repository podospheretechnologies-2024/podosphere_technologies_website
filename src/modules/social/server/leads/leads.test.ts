import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (text: string) => text }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn(), findMany: vi.fn() },
    socialLead: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    socialLeadForm: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  },
}));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: async () => 'page-token' },
}));
const graphGet = vi.fn();
vi.mock('../integrations/providers/meta/graph-client', async (original) => {
  const real = await original<typeof import('../integrations/providers/meta/graph-client')>();
  return {
    ...real,
    graphGet: (...args: unknown[]) => graphGet(...args),
    graphGetAll: async (...args: unknown[]) => (await graphGet(...args)).data,
  };
});
const newLead = vi.fn();
const notify = vi.fn();
vi.mock('../notifications/notification.service', () => ({
  notificationService: {
    newLead: (...args: unknown[]) => newLead(...args),
    create: (...args: unknown[]) => notify(...args),
  },
}));
const onNewLead = vi.fn();
vi.mock('../whatsapp/lead-whatsapp.service', () => ({
  leadWhatsAppService: { onNewLead: (...args: unknown[]) => onNewLead(...args) },
}));
const leadCreated = vi.fn();
vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { leadCreated: (...args: unknown[]) => leadCreated(...args) },
}));
vi.mock('../podocrm/podocrm-whatsapp-sync.repository', () => ({
  podoCrmWhatsAppSyncRepository: { listAll: vi.fn(), findByOrganization: vi.fn() },
}));

import { prisma } from '@/shared/lib/prisma';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { podoCrmLeadSyncService } from '../podocrm/podocrm-lead-sync.service';
import { podoCrmWhatsAppSyncRepository } from '../podocrm/podocrm-whatsapp-sync.repository';
import { catchUpLeads } from './lead-catchup';
import { ingestLead } from './lead-ingest';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const HOUR = 60 * 60 * 1000;
const page = {
  id: 'int-1',
  organizationId: 'org-a',
  customerId: 'c1',
  internalId: 'page-1',
  disabled: false,
  refreshNeeded: false,
};
const ago = (ms: number) => new Date(Math.floor((Date.now() - ms) / 1000) * 1000);
const graphLead = (id: string, createdAt: Date) => ({
  id,
  created_time: createdAt.toISOString().replace('.000Z', '+0000'),
  form_id: 'f1',
  is_organic: true,
  platform: 'ig',
  field_data: [
    { name: 'full_name', values: ['Asha'] },
    { name: 'phone_number', values: ['+919800000000'] },
  ],
  custom_disclaimer_responses: [{ checkbox_key: 'news_ok', is_checked: '1' }],
});

type Lead = Record<string, unknown> & { id: string; createdAt: Date };
let leads: Lead[] = [];
let form: Record<string, unknown>;
const pushLead = vi.spyOn(podoCrmLeadSyncService, 'pushLead');
const takesLeadsOf = vi.spyOn(podoCrmLeadSyncService, 'takesLeadsOf');

const base = { organizationId: 'org-a', customerId: 'c1', pageId: 'page-1' };
const webhook = (leadgenId: string) =>
  ingestLead({
    ...base,
    leadgenId,
    mode: 'webhook',
    webhookValue: { leadgen_id: leadgenId, form_id: 'f1', page_id: 'page-1' },
  });
/** Lets the work that nobody waits for run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const effects = () => [newLead, onNewLead, leadCreated, pushLead].map((fn) => fn.mock.calls.length);

let formLeads: ReturnType<typeof graphLead>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  leads = [];
  formLeads = [];
  form = { id: 'lf-1', formId: 'f1', name: 'Diwali offer', status: 'ACTIVE' };
  newLead.mockResolvedValue(null);
  notify.mockResolvedValue(null);
  takesLeadsOf.mockResolvedValue(true);
  pushLead.mockResolvedValue({ ok: true, crmExternalId: 'crm-1' });

  const byKey = (externalId: string) =>
    leads.find((lead) => lead.externalId === externalId) ?? null;
  const add = (data: Record<string, unknown>) => {
    const lead = {
      id: `lead-${leads.length + 1}`,
      createdAt: new Date(),
      crmSyncedAt: null,
      catchUpAt: null,
      ...data,
    } as Lead;
    leads.push(lead);
    return lead;
  };
  db.socialIntegration.findFirst.mockResolvedValue(page);
  db.socialIntegration.findMany.mockResolvedValue([page]);
  db.socialLead.findFirst.mockImplementation(async ({ where }) => {
    const lead = byKey(where.externalId);
    return lead && { ...lead };
  });
  db.socialLead.findUnique.mockImplementation(async ({ where }) =>
    byKey(where.organizationId_source_externalId.externalId)
  );
  db.socialLead.create.mockImplementation(async ({ data }) => add(data));
  db.socialLead.upsert.mockImplementation(async ({ where, create, update }) => {
    const lead = byKey(where.organizationId_source_externalId.externalId);
    return lead ? Object.assign(lead, update) : add(create);
  });
  db.socialLead.update.mockImplementation(async ({ where, data }) =>
    Object.assign(
      leads.find((lead) => lead.id === where.id)!,
      data
    )
  );
  db.socialLead.updateMany.mockImplementation(async ({ where, data }) => {
    const lead = leads.find((item) => item.id === where.id && item.catchUpAt);
    if (lead) Object.assign(lead, data);
    return { count: lead ? 1 : 0 };
  });
  db.socialLeadForm.findUnique.mockImplementation(async () => form);
  db.socialLeadForm.upsert.mockImplementation(async () => form);
  db.socialLeadForm.update.mockImplementation(async ({ data }) => Object.assign(form, data));

  graphGet.mockImplementation(async (_config, path: string) => {
    if (path === 'page-1/leadgen_forms') return { data: [{ id: 'f1', name: 'Diwali offer' }] };
    if (path === 'f1/leads') return { data: formLeads };
    return graphLead(path, new Date());
  });
});

describe('a lead from the webhook', () => {
  it('is saved with its form, consents and origin, and goes everywhere once', async () => {
    expect(await webhook('l1')).toEqual({ leadId: 'lead-1', created: true });
    await settle();
    expect(leads[0]).toMatchObject({
      source: 'facebook',
      name: 'Asha',
      waId: '919800000000',
      formId: 'f1',
      payload: {
        page_id: 'page-1',
        form_name: 'Diwali offer',
        is_organic: true,
        platform: 'ig',
        consents: [{ key: 'news_ok', agreed: true }],
      },
    });
    expect(effects()).toEqual([1, 1, 1, 1]);
    expect(leads[0]!.crmSyncedAt).toBeInstanceOf(Date);

    // Meta delivers it again: already in the CRM.
    expect(await webhook('l1')).toEqual({ leadId: 'lead-1', created: false });
    await settle();
    expect(effects()).toEqual([1, 1, 1, 1]);
  });

  it('is asked for with today’s fields when Meta does not know the new ones', async () => {
    graphGet.mockImplementation(async (_config, _path, _token, params) => {
      if (params.fields.includes('is_organic')) throw new GraphApiError('Unknown field', 400, 100);
      return { id: 'l1', field_data: [{ name: 'email', values: ['a@example.com'] }] };
    });
    await webhook('l1');
    expect(leads[0]).toMatchObject({ email: 'a@example.com' });
    expect(graphGet.mock.calls[1]![3].fields).toBe(
      'field_data,ad_id,ad_name,adset_name,campaign_id,campaign_name,form_id,created_time'
    );
  });

  it('is saved without a form name when Meta does not give it, and never logs a token', async () => {
    db.socialLeadForm.findUnique.mockResolvedValue(null);
    graphGet.mockRejectedValue(new Error('Malformed access token page-token'));
    await webhook('l1');
    expect(leads[0]).toMatchObject({ formId: 'f1', name: null });
    expect(leads[0]!.payload).not.toHaveProperty('form_name');
    const logged = [vi.mocked(console.error), vi.mocked(console.warn)].flatMap(
      (fn) => fn.mock.calls
    );
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain('page-token');
  });
});

describe('the lead catch-up', () => {
  it('only saves what it finds, with one line for the client’s team', async () => {
    const createdAt = ago(3 * 24 * HOUR);
    formLeads = [graphLead('l1', createdAt), graphLead('l2', ago(2 * HOUR))];
    expect(await catchUpLeads()).toEqual({ recovered: 2 });
    await settle();
    expect(leads[0]).toMatchObject({
      externalId: 'l1',
      customerId: 'c1',
      createdAt,
      catchUpAt: expect.any(Date),
      formId: 'f1',
      payload: { page_id: 'page-1', form_name: 'Diwali offer' },
    });
    expect(effects()).toEqual([0, 0, 0, 0]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toMatchObject({
      organizationId: 'org-a',
      customerId: 'c1',
      content: '2 leads were recovered from Meta. No WhatsApp or CRM message was sent for them.',
    });
  });

  it('adds nothing to a lead the webhook brought', async () => {
    await webhook('l1');
    formLeads = [graphLead('l1', ago(2 * HOUR))];
    expect(await catchUpLeads()).toEqual({ recovered: 0 });
    await settle();
    expect(leads).toHaveLength(1);
    expect(leads[0]!.catchUpAt).toBeNull();
    expect(effects()).toEqual([1, 1, 1, 1]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('lets a late webhook tell about a fresh lead, once', async () => {
    formLeads = [graphLead('l1', ago(2 * HOUR))];
    await catchUpLeads();
    expect(await webhook('l1')).toEqual({ leadId: 'lead-1', created: false });
    await webhook('l1');
    await settle();
    expect(leads).toHaveLength(1);
    expect(effects()).toEqual([1, 1, 1, 1]);
  });

  it('keeps an old lead quiet when its webhook comes late', async () => {
    formLeads = [graphLead('l1', ago(25 * HOUR))];
    await catchUpLeads();
    await webhook('l1');
    await settle();
    expect(effects()).toEqual([0, 0, 0, 0]);
    expect(leads[0]!.catchUpAt).toBeInstanceOf(Date);
  });

  it('leaves the newest leads to the webhook and reads on from there next time', async () => {
    const now = new Date();
    formLeads = [graphLead('l1', ago(10 * 60 * 1000))];
    expect(await catchUpLeads(now)).toEqual({ recovered: 0 });
    const cursor = new Date(now.getTime() - HOUR / 2);
    expect(form.catchUpCursor).toEqual(cursor);

    const since = () => JSON.parse(graphGet.mock.calls.at(-1)![3].filtering)[0];
    expect(since()).toEqual({
      field: 'time_created',
      operator: 'GREATER_THAN',
      value: Math.floor((now.getTime() - 7 * 24 * HOUR) / 1000),
    });
    await catchUpLeads(now);
    expect(since().value).toBe(Math.floor(cursor.getTime() / 1000));
    form.catchUpCursor = new Date(0);
    await catchUpLeads(now);
    expect(since().value).toBe(Math.floor((now.getTime() - 30 * 24 * HOUR) / 1000));
  });

  it('keeps its place when Meta fails or has more than it may read', async () => {
    graphGet.mockImplementation(async (_config, path: string) => {
      if (path === 'page-1/leadgen_forms') return { data: [{ id: 'f1' }] };
      throw new GraphApiError('Try later', 500, 2);
    });
    await catchUpLeads();
    expect(form).toMatchObject({ lastError: 'Try later' });
    expect(form.catchUpCursor).toBeUndefined();

    graphGet.mockImplementation(async (_config, path: string) =>
      path === 'page-1/leadgen_forms'
        ? { data: [{ id: 'f1' }] }
        : { data: [graphLead('l1', ago(HOUR))], paging: { next: 'more', cursors: { after: 'x' } } }
    );
    graphGet.mockClear();
    await catchUpLeads();
    expect(graphGet).toHaveBeenCalledTimes(4);
    expect(form.catchUpCursor).toBeUndefined();
    expect(form.lastError).toContain('not all were read');
  });

  it('reads a Page for the workspace that gets its webhooks, and not when that one is off', async () => {
    db.socialIntegration.findMany.mockResolvedValue([
      { ...page, disabled: true },
      { ...page, id: 'int-2', organizationId: 'org-b' },
    ]);
    await catchUpLeads();
    expect(graphGet).not.toHaveBeenCalled();
  });

  it('goes on with the next Page when one may not read leads', async () => {
    db.socialIntegration.findMany.mockResolvedValue([{ ...page, internalId: 'page-0' }, page]);
    formLeads = [graphLead('l1', ago(HOUR))];
    const answer = graphGet.getMockImplementation()!;
    graphGet.mockImplementation(async (config, path: string) => {
      if (path.startsWith('page-0')) throw new GraphApiError('Permission', 403, 200);
      return answer(config, path);
    });
    expect(await catchUpLeads()).toEqual({ recovered: 1 });
  });
});

it('the CRM retry skips recovered leads', async () => {
  vi.mocked(podoCrmWhatsAppSyncRepository.listAll).mockResolvedValue([
    {
      organizationId: 'org-a',
      createdAt: new Date(0),
      leadScope: 'all',
      leadScopeSetAt: new Date(0),
    },
  ] as never);
  db.socialLead.findMany.mockResolvedValue([]);
  await podoCrmLeadSyncService.retryFailedPushes();
  expect(db.socialLead.findMany.mock.calls[0]![0].where).toMatchObject({
    crmSyncedAt: null,
    catchUpAt: null,
  });
});
