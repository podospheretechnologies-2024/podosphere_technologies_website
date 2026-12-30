import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_APP_ID: 'app', META_APP_SECRET: 's', META_GRAPH_VERSION: 'v26.0' }),
}));
vi.mock('@/shared/lib/crypto', () => ({ encrypt: () => 'encrypted', decrypt: () => 'token' }));
const connections = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialWhatsAppConnection: connections,
    socialCustomer: { findFirst: async () => ({ id: 'client-b' }) },
  },
}));
vi.mock('../saved-answers/saved-answer', () => ({ forgetSaved: vi.fn() }));

import { whatsappOnboardingService as service } from './whatsapp-growth.service';

const OFF = {
  callsEnabled: false,
  callsOutbound: false,
  callsRecord: false,
  callsTranscribe: false,
  callsSummarize: false,
  callsRecordPurpose: '',
};
const signUp = (customerId: string) =>
  service.completeSignup(
    { organizationId: 'org-1', customerIds: [customerId] },
    { code: 'c', wabaId: 'w', phoneNumberId: 'n', displayPhone: '+00 1', businessName: 'A' }
  );

beforeEach(() => {
  vi.clearAllMocks();
  connections.findFirst.mockResolvedValue({ customerId: 'client-a' });
  connections.findUnique.mockResolvedValue({ organizationId: 'org-1', customerId: 'client-a' });
  connections.findMany.mockResolvedValue([]);
  connections.upsert.mockResolvedValue({ id: 'number' });
  vi.stubGlobal('fetch', async () => Response.json({ access_token: 'token' }));
});

describe('a number with calls and recordings switched on', () => {
  it('loses all of it when it is given to another client', async () => {
    await service.assignConnection('org-1', 'number', 'client-b');
    expect(connections.updateMany.mock.calls[0][0].data).toMatchObject({
      customerId: 'client-b',
      ...OFF,
    });
  });

  it('keeps it when nothing moves', async () => {
    await service.assignConnection('org-1', 'number', 'client-a');
    expect(connections.updateMany.mock.calls[0][0].data).toEqual({ customerId: 'client-a' });
  });

  it('also when another client or workspace connects it', async () => {
    const saved = () => connections.upsert.mock.calls.at(-1)![0].update;
    await signUp('client-a').catch(() => undefined);
    expect(saved()).not.toHaveProperty('callsRecord');
    await signUp('client-b').catch(() => undefined);
    expect(saved()).toMatchObject(OFF);
    connections.findUnique.mockResolvedValue({ organizationId: 'org-2', customerId: 'client-a' });
    await signUp('client-a').catch(() => undefined);
    expect(saved()).toMatchObject(OFF);
  });
});
