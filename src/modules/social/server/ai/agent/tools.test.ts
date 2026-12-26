import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/client-scope', () => ({
  scopeWhere: () => ({ organizationId: 'org-a', customerId: { in: ['client-a'] } }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    socialPost: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock('../../analytics/analytics.service', () => ({ analyticsService: { summary: vi.fn() } }));
vi.mock('../../inbox/inbox.service', () => ({ inboxService: { listLeads: vi.fn() } }));
vi.mock('../claude.client', () => ({ customerIdFromScope: () => 'client-a' }));

import { analyticsService } from '../../analytics/analytics.service';
import { inboxService } from '../../inbox/inbox.service';
import { buildAgentTools, gatherClientAgentContext } from './tools';

const scope = { organizationId: 'org-a', customerIds: ['client-a'] };

beforeEach(() => {
  vi.mocked(analyticsService.summary).mockResolvedValue({
    totals: { published: 7, failed: 3, scheduled: 2, drafts: 11 },
    successRate: 70,
    channels: [{ id: 'ig', name: 'Insta', providerName: 'Instagram', published: 7, failed: 3 }],
    posts: [],
  } as never);
  vi.mocked(inboxService.listLeads).mockResolvedValue([
    { id: 'lead-1', name: 'Asha', stage: 'new', assigneeName: 'Ravi', waError: 'Token expired' },
  ] as never);
});

describe('what the AI knows about posts and leads', () => {
  it('says nothing about failed posts, drafts or staff when a client asks', async () => {
    const data = await gatherClientAgentContext(scope, { forClient: true });
    expect(data).toContain('"published":7');
    expect(data).toContain('Asha');
    expect(data).not.toMatch(/fail|successRate|draft|Ravi|Token/i);

    const tools = buildAgentTools({ scope, threadId: 't', readOnly: true });
    expect(tools.map((tool) => tool.name)).not.toContain('create_post_draft');
    const run = (name: string, args: object) =>
      tools.find((tool) => tool.name === name)!.run(args as never);
    const answers = await Promise.all([
      run('get_analytics', { startDate: '2026-12-01', endDate: '2026-12-26' }),
      run('list_leads', {}),
    ]);
    expect(JSON.stringify(answers)).not.toMatch(/fail|successRate|draft|Ravi|Token/i);
  });

  it('keeps telling the agency', async () => {
    const data = JSON.parse(await gatherClientAgentContext(scope, { forClient: false }));
    expect(data.analyticsLast30Days).toMatchObject({
      totals: { failed: 3, drafts: 11 },
      successRate: 70,
      channels: [{ failed: 3 }],
    });
    expect(data.leads[0]).toMatchObject({ assigneeName: 'Ravi' });
  });
});
