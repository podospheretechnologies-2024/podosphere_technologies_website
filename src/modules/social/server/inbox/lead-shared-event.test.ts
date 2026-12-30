import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn() },
    socialLead: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    socialLeadForm: { findMany: vi.fn() },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: async () => 'token' },
}));
vi.mock('../integrations/providers/meta/graph-client', () => ({
  graphGet: async () => ({ field_data: [{ name: 'City', values: ['Jaipur'] }] }),
  graphPost: vi.fn(),
  graphDelete: vi.fn(),
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: async () => null },
}));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({
  leadWhatsAppService: { onNewLead: vi.fn() },
}));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({
  podoCrmLeadSyncService: { mayAutoPush: async () => false },
}));
const leadCreated = vi.fn();
vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { leadCreated: (...args: unknown[]) => leadCreated(...args) },
}));

import { prisma } from '@/shared/lib/prisma';
import { inboxService } from './inbox.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const webhook = {
  object: 'page',
  entry: [{ id: 'page-1', changes: [{ field: 'leadgen', value: { leadgen_id: 'lg-1' } }] }],
};

describe('a form lead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialIntegration.findFirst.mockResolvedValue({ organizationId: 'org-a', customerId: 'c1' });
    db.socialLead.create.mockResolvedValue({ id: 'lead-1', createdAt: new Date() });
    db.socialLead.update.mockResolvedValue({ id: 'lead-1', createdAt: new Date() });
  });

  it('is offered to the Operations portal once, when it is new', async () => {
    expect(await inboxService.ingestPageWebhook(webhook)).toEqual({ stored: 1 });
    expect(leadCreated).toHaveBeenCalledWith('org-a', 'lead-1', 'page-1');

    db.socialLead.create.mockRejectedValue({ code: 'P2002' });
    await inboxService.ingestPageWebhook(webhook);
    expect(leadCreated).toHaveBeenCalledTimes(1);
  });

  it('goes to the same workspace every time when two have the Page', async () => {
    await inboxService.ingestPageWebhook(webhook);
    expect(db.socialIntegration.findFirst.mock.calls[0]![0]).toMatchObject({
      where: { internalId: 'page-1' },
      orderBy: { id: 'asc' },
    });
  });

  it('shows its answers only where they are asked for', async () => {
    db.socialLead.findMany.mockResolvedValue([
      { id: 'lead-1', payload: { answers: { city: 'Jaipur' } }, createdAt: new Date() },
    ]);
    const scope = { organizationId: 'org-a', customerIds: ['c1'] };
    const [plain] = await inboxService.listLeads(scope);
    expect(plain).not.toHaveProperty('answers');
    const [full] = await inboxService.listLeads(scope, { withAnswers: true });
    expect(full).toMatchObject({ answers: [{ question: 'City', answer: 'Jaipur' }] });
  });

  it('can be listed by form, inside the scope, and older leads get the form’s name', async () => {
    db.socialLead.findMany.mockResolvedValue([
      { id: 'lead-1', payload: { form_id: 'f1' }, createdAt: new Date() },
    ]);
    db.socialLeadForm.findMany.mockResolvedValue([{ formId: 'f1', name: 'Diwali offer' }]);
    const scope = { organizationId: 'org-a', customerIds: ['c1'] };
    const [lead] = await inboxService.listLeads(scope, { formId: 'f1' });
    expect(lead).toMatchObject({ formId: 'f1', formName: 'Diwali offer', recovered: false });
    expect(db.socialLead.findMany.mock.calls[0]![0].where).toEqual({
      AND: [
        { organizationId: 'org-a', customerId: { in: ['c1'] } },
        {
          OR: [
            { formId: 'f1' },
            { formId: null, payload: { path: '$.form_id', equals: 'f1' } },
          ],
        },
      ],
    });
    expect(db.socialLeadForm.findMany.mock.calls[0]![0].where).toMatchObject({
      organizationId: 'org-a',
    });
  });
});
