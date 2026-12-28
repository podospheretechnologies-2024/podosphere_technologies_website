import { beforeEach, describe, expect, it, vi } from 'vitest';

const { app, pages, adAccounts, access } = vi.hoisted(() => ({
  app: vi.fn(),
  pages: vi.fn(),
  adAccounts: vi.fn(),
  access: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/modules/social/server/integrations/providers/meta/meta-webhook-subscribe', () => ({
  subscribeAppPageAndInstagramWebhooks: app,
  subscribeScopedMetaPages: pages,
  subscribeScopedAdAccounts: adAccounts,
}));
vi.mock('@/shared/server/access', () => ({ requireRole: access, getAccess: access }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-podo-client': 'client-a' }),
  cookies: async () => ({ get: () => undefined }),
}));

import { HttpError } from '@/shared/server/http-error';
import { POST } from './route';

const post = (body = '{}') =>
  POST(new Request('http://localhost/x', { method: 'POST', body }) as never);
const admin = (isPlatformAdmin: boolean) => ({
  organization: { id: 'org-a' },
  role: 'ADMIN',
  clientIds: 'all',
  can: () => true,
  isPlatformAdmin,
});

describe('Meta webhook setup', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    app.mockResolvedValue([{ ok: true, target: 'app:page' }]);
    pages.mockResolvedValue([{ ok: true, target: 'page:1' }]);
    adAccounts.mockResolvedValue([]);
  });

  it('is not for members', async () => {
    access.mockRejectedValue(new HttpError(403, 'No'));
    expect((await post()).status).toBe(403);
    expect(access).toHaveBeenCalledWith('ADMIN');
    expect(pages).not.toHaveBeenCalled();
    expect(app).not.toHaveBeenCalled();
  });

  it('refreshes a workspace admin’s own Pages, and leaves the app alone', async () => {
    access.mockResolvedValue(admin(false));
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, app: [] });
    expect(pages).toHaveBeenCalledWith({ organizationId: 'org-a', customerIds: ['client-a'] });
    expect(app).not.toHaveBeenCalled();
  });

  it('lets only the platform admin set the app, always to this server’s own address', async () => {
    access.mockResolvedValue(admin(true));
    expect((await post('{"url":"https://evil.example"}')).status).toBe(200);
    expect(app).toHaveBeenCalledWith();
  });

  it('can leave the Pages out', async () => {
    access.mockResolvedValue(admin(true));
    await post('{"subscribePages":false}');
    expect(pages).not.toHaveBeenCalled();
    expect(adAccounts).not.toHaveBeenCalled();
  });
});
