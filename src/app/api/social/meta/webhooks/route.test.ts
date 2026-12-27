import { beforeEach, describe, expect, it, vi } from 'vitest';

const { subscribe, admin } = vi.hoisted(() => ({ subscribe: vi.fn(), admin: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/modules/social/server/integrations/providers/meta/meta-webhook-subscribe', () => ({
  subscribeAppPageAndInstagramWebhooks: subscribe,
  subscribeScopedMetaPages: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/shared/server/access', () => ({ requirePlatformAdmin: admin }));
vi.mock('@/shared/server/client-scope', () => ({ getClientScope: vi.fn() }));

import { HttpError } from '@/shared/server/http-error';
import { POST } from './route';

const post = () =>
  POST(new Request('http://localhost/x', { method: 'POST', body: '{}' }) as never);

describe('Meta webhook setup', () => {
  beforeEach(() => subscribe.mockReset().mockResolvedValue([{ ok: true, target: 'app' }]));

  it('is for the platform admin', async () => {
    admin.mockRejectedValue(new HttpError(404, 'Not found'));
    expect((await post()).status).toBe(404);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('subscribes this server’s own address', async () => {
    admin.mockResolvedValue({});
    expect((await post()).status).toBe(200);
    expect(subscribe).toHaveBeenCalledWith();
  });
});
