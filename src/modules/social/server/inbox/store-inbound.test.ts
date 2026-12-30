import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('../assign/assign-engine', () => ({ assignNew: vi.fn() }));
const db = vi.hoisted(() => ({
  socialInboxThread: { findUnique: vi.fn(), upsert: vi.fn() },
  socialInboxMessage: { findFirst: vi.fn(), create: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import { assignNew } from '../assign/assign-engine';
import { storeInbound } from './store-inbound';

const wrote = (kind: 'dm' | 'comment') =>
  storeInbound({
    organizationId: 'org-1',
    customerId: 'client-1',
    platform: 'instagram',
    kind,
    channelInternalId: 'ig-1',
    contactExternalId: 'person-1',
    messageExternalId: null,
    body: 'Hi',
    needsReply: true,
  });
const known = (takenByMember: boolean) =>
  db.socialInboxThread.findUnique.mockResolvedValue({
    id: 'thread-1',
    lastDirection: 'inbound',
    firstResponseAt: null,
    slaDueAt: null,
    takenByMember,
  });
const changed = () => db.socialInboxThread.upsert.mock.calls[0][0].update;

beforeEach(() => {
  vi.clearAllMocks();
  db.socialInboxThread.upsert.mockResolvedValue({ id: 'thread-1', customerId: 'client-1' });
  db.socialInboxMessage.create.mockResolvedValue({ id: 'message-1' });
  db.socialInboxMessage.findFirst.mockResolvedValue(null);
});

describe('the first direct message after a comment', () => {
  it('goes to whoever is next, not to the member who took the public comment', async () => {
    known(true);
    await wrote('dm');
    expect(changed()).toMatchObject({ assigneeId: null, assignedAt: null, takenByMember: false });
    expect(assignNew).toHaveBeenCalled();
  });

  it('stays with an owner that an admin picked', async () => {
    known(false);
    await wrote('dm');
    expect(changed()).not.toHaveProperty('assigneeId');
  });

  it('changes nothing in a chat that had direct messages, nor for another comment', async () => {
    known(true);
    await wrote('comment');
    expect(changed()).not.toHaveProperty('assigneeId');
    db.socialInboxThread.upsert.mockClear();
    db.socialInboxMessage.findFirst.mockResolvedValue({ id: 'earlier' });
    await wrote('dm');
    expect(changed()).not.toHaveProperty('assigneeId');
  });
});
