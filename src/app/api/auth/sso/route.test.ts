import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ set: vi.fn(), delete: vi.fn() })),
}));
vi.mock('@/modules/auth/server/session', () => ({ createSession: vi.fn() }));
vi.mock('@/modules/social/server/ops-portal/sso.service', () => ({
  ssoService: { peek: vi.fn(), consume: vi.fn() },
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/client-scope', () => ({ CLIENT_SCOPE_COOKIE: 'podo_client' }));

import { createSession } from '@/modules/auth/server/session';
import { ssoService } from '@/modules/social/server/ops-portal/sso.service';
import { GET, POST } from './route';

const URL_BASE = 'https://social.example.com/api/auth/sso';
const post = (headers: Record<string, string>) =>
  new NextRequest(URL_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: 'token=abc',
  });

describe('/api/auth/sso', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ssoService.consume).mockResolvedValue({
      userId: 'u1',
      organizationId: 'org-a',
      customerId: null,
    });
  });

  it('GET only asks for confirmation, with the name escaped', async () => {
    vi.mocked(ssoService.peek).mockResolvedValue({ name: '<b>A</b>', email: 'a@example.com' });
    const response = await GET(new NextRequest(`${URL_BASE}?token=abc`));
    const html = await response.text();
    expect(html).toContain('a@example.com');
    expect(html).not.toContain('<b>A</b>');
    expect(ssoService.consume).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('refuses a cross-site POST without touching the token', async () => {
    for (const headers of [
      { 'sec-fetch-site': 'cross-site' },
      { origin: 'https://evil.example' },
      {} as Record<string, string>,
    ]) {
      const response = await POST(post(headers));
      expect(response.headers.get('location')).toContain('/login?error=sso');
    }
    expect(ssoService.consume).not.toHaveBeenCalled();
  });

  it('signs in on a same-origin POST and redirects with 303', async () => {
    const response = await POST(post({ origin: 'https://social.example.com' }));
    expect(createSession).toHaveBeenCalledWith('u1', 'org-a');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://social.example.com/dashboard/social');
  });
});
