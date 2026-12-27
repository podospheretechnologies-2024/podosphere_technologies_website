import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    dataDeletionRequest: { create: vi.fn(), findUnique: vi.fn() },
    user: { findFirst: vi.fn() },
  },
}));
const counters = new Map<string, number>();
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    eval: async (_script: string, _keys: number, key: string) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return counters.get(key);
    },
  },
}));
const queueAdd = vi.fn();
vi.mock('@/modules/social/server/integrations/integration.queue', () => ({
  getIntegrationQueue: () => ({ add: queueAdd }),
  INTEGRATION_JOB: {},
}));
const notify = vi.fn().mockResolvedValue(null);
vi.mock('@/modules/social/server/notifications/notification.service', () => ({
  notificationService: { dataDeletionRequested: (...args: unknown[]) => notify(...args) },
}));

import { prisma } from '@/shared/lib/prisma';
import { POST } from './route';

const post = (email: string, ip = '192.0.2.1') =>
  POST(
    new Request('https://social.example.com/api/data-deletion', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify({ email }),
    })
  );

describe('POST /api/data-deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    counters.clear();
    vi.mocked(prisma.user.findFirst).mockResolvedValue(null);
  });

  it('only records the request and tells the workspace', async () => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue({ organizationId: 'org-a' } as never);
    const response = await post('Owner@Example.com');

    expect(response.status).toBe(201);
    expect(vi.mocked(prisma.dataDeletionRequest.create).mock.calls[0]![0].data).toMatchObject({
      email: 'owner@example.com',
      status: 'received',
      source: 'web_form',
    });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('org-a', 'owner@example.com'));
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('gives an unknown email the same answer', async () => {
    const unknown = await post('nobody@example.com');
    vi.mocked(prisma.user.findFirst).mockResolvedValue({ organizationId: 'org-a' } as never);
    const known = await post('owner@example.com');

    const shape = async (response: Response) => {
      const body = (await response.json()) as Record<string, string>;
      const code = body.confirmation_code!;
      expect(code).toMatch(/^[0-9a-f]{16}$/);
      return { status: response.status, body: JSON.stringify(body).replaceAll(code, 'CODE') };
    };
    expect(await shape(unknown)).toEqual(await shape(known));
  });

  it('limits requests per email and per IP', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await post('a@example.com', `192.0.2.${i}`)).status).toBe(201);
    }
    expect((await post('a@example.com', '192.0.2.50')).status).toBe(429);
    for (let i = 0; i < 10; i++) await post(`b${i}@example.com`, '192.0.2.50');
    expect((await post('c@example.com', '192.0.2.50')).status).toBe(429);
  });
});
