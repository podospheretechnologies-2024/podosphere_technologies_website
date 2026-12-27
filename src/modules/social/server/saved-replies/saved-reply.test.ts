import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const db = vi.hoisted(() => ({
  socialSavedReply: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import { savedReplyRepository } from './saved-reply.repository';
import { savedReplyService } from './saved-reply.service';

const oneClient = { organizationId: 'org-1', customerIds: ['client-1'] };
const body = { title: 'Price', body: 'Hi {name}' };

beforeEach(() => vi.resetAllMocks());

describe('saved replies', () => {
  it('lists the picked client’s own replies and the ones for everyone, nobody else’s', async () => {
    await savedReplyRepository.list(oneClient);
    expect(db.socialSavedReply.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-1',
      OR: [{ customerId: { in: ['client-1'] } }, { customerId: null }],
      deletedAt: null,
    });
  });

  it('lists everything for all clients and nothing for a member without one', async () => {
    await savedReplyRepository.list({ organizationId: 'org-1', customerIds: 'all' });
    await savedReplyRepository.list({ organizationId: 'org-1', customerIds: [] });
    const [all, none] = db.socialSavedReply.findMany.mock.calls.map(([args]) => args.where);
    expect(all).toEqual({ organizationId: 'org-1', deletedAt: null });
    expect(none).toEqual({ organizationId: 'org-1', customerId: { in: [] }, deletedAt: null });
  });

  it('does not change a reply for everyone while one client is picked', async () => {
    db.socialSavedReply.findFirst.mockResolvedValue(null);
    await expect(savedReplyService.update(oneClient, 'shared', body)).rejects.toThrow('not found');
    await expect(savedReplyService.remove(oneClient, 'shared')).rejects.toThrow('not found');
    expect(db.socialSavedReply.findFirst.mock.calls[0][0].where).toMatchObject({
      customerId: { in: ['client-1'] },
    });
    expect(db.socialSavedReply.update).not.toHaveBeenCalled();
  });

  it('refuses a new reply from a member without a client', async () => {
    const nobody = { organizationId: 'org-1', customerIds: [] };
    await expect(savedReplyService.create(nobody, body)).rejects.toThrow('Pick a client first');
    expect(db.socialSavedReply.create).not.toHaveBeenCalled();
  });
});
