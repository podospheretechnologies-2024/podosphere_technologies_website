import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_SYSTEM_USER_TOKEN: 'server-token' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn() },
    socialLead: { findFirst: vi.fn(), upsert: vi.fn() },
    user: { findFirst: vi.fn() },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: async () => 'page-token' },
}));
const graphGet = vi.fn();
vi.mock('../integrations/providers/meta/graph-client', () => ({
  graphGet: (...args: unknown[]) => graphGet(...args),
  graphPost: vi.fn(),
  graphDelete: vi.fn(),
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { newLead: async () => null },
}));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({
  leadWhatsAppService: { onNewLead: vi.fn() },
}));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({
  podoCrmLeadSyncService: { takesLeadsOf: async () => false },
}));

import { prisma } from '@/shared/lib/prisma';
import { inboxService } from './inbox.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const tokensUsed = () => graphGet.mock.calls.map((call) => call[2]);

async function receiveLead(organizationId: string) {
  db.socialIntegration.findFirst.mockResolvedValue({ organizationId, customerId: 'c1' });
  return inboxService.ingestPageWebhook({
    object: 'page',
    entry: [{ id: 'page-1', changes: [{ field: 'leadgen', value: { leadgen_id: 'lg-1' } }] }],
  });
}

describe('reading a lead form when the Page token cannot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    graphGet.mockRejectedValue(new Error('permission'));
    db.socialLead.findFirst.mockResolvedValue({ id: 'lead-1' });
    db.socialLead.upsert.mockResolvedValue({ id: 'lead-1' });
    db.user.findFirst.mockImplementation(
      async ({ where }: { where: { organizationId?: string } }) =>
        (where.organizationId ?? 'org-operator') === 'org-operator' ? { id: 'admin' } : null
    );
  });

  it('falls back to the server token in the operator’s workspace', async () => {
    await receiveLead('org-operator');
    expect(tokensUsed()).toEqual(['page-token', 'server-token']);
  });

  it('stays with the Page token in any other workspace, and still saves the lead', async () => {
    expect(await receiveLead('org-other')).toEqual({ stored: 1 });
    expect(tokensUsed()).toEqual(['page-token']);
    expect(db.socialLead.upsert).toHaveBeenCalledTimes(1);
  });
});
