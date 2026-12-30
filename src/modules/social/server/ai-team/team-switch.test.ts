import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({
  socialCustomer: { findFirst: vi.fn(), updateMany: vi.fn() },
  organization: { findUnique: vi.fn() },
}));
const logAudit = vi.hoisted(() => vi.fn());
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: {} }));
vi.mock('../ai/branded-template.service', () => ({ resolveBrandVisuals: vi.fn() }));
vi.mock('../ai/claude.client', () => ({ costFromTokenSums: vi.fn(), startOfUtcMonth: vi.fn() }));
vi.mock('../ai/post-helper.service', () => ({ textKey: vi.fn() }));
vi.mock('../billing/plan.service', () => ({ planService: {} }));
vi.mock('../client-chat/client-chat.service', () => ({ chatTabLevel: () => 'act' }));
vi.mock('../media/media.service', () => ({ mediaService: {} }));
vi.mock('../posts/post.service', () => ({ postService: {} }));
vi.mock('./team-jobs', () => ({}));
vi.mock('./team-posts', () => ({}));
vi.mock('./team-run.service', () => ({ startReview: vi.fn() }));

import { teamSwitchService } from './team-switch.service';
import { loadTeamClient } from './team.service';

const scope = { organizationId: 'o1', customerIds: ['c1'] };

describe('the switch of the AI team', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  });

  it('lets nothing through for a client where it is off', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({
      name: 'Aroma',
      portalTabs: null,
      aiTeamEnabled: false,
    });
    await expect(loadTeamClient(scope)).rejects.toMatchObject({ status: 403 });
    db.socialCustomer.findFirst.mockResolvedValue({
      name: 'Aroma',
      portalTabs: null,
      aiTeamEnabled: true,
    });
    await expect(loadTeamClient(scope)).resolves.toMatchObject({ customerId: 'c1' });
  });

  it('changes one client of this workspace, and writes it down once', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({ name: 'Aroma', aiTeamEnabled: true });
    db.socialCustomer.updateMany.mockResolvedValue({ count: 1 });
    await expect(teamSwitchService.set(scope, true)).resolves.toEqual({
      client: 'Aroma',
      enabled: true,
    });
    expect(db.socialCustomer.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', organizationId: 'o1', deletedAt: null, aiTeamEnabled: false },
      data: { aiTeamEnabled: true },
    });
    expect(logAudit).toHaveBeenCalledTimes(1);

    db.socialCustomer.updateMany.mockResolvedValue({ count: 0 });
    await teamSwitchService.set(scope, true);
    expect(logAudit).toHaveBeenCalledTimes(1);
  });

  it('needs one client', async () => {
    await expect(
      teamSwitchService.set({ organizationId: 'o1', customerIds: 'all' }, true)
    ).rejects.toMatchObject({ status: 400 });
    expect(db.socialCustomer.updateMany).not.toHaveBeenCalled();
  });
});
