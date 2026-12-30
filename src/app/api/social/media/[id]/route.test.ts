import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: session.permissions }],
    },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({
  getCurrentUser: async () => ({
    id: 'user-1',
    role: 'MEMBER',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/modules/social/server/posts/post.repository', () => ({ postRepository: {} }));
vi.mock('@/modules/social/server/media/media.service', () => ({
  mediaService: { setAlt: vi.fn(), remove: vi.fn() },
}));

import { mediaService } from '@/modules/social/server/media/media.service';
import { DELETE, PATCH } from './route';

const ctx = { params: Promise.resolve({ id: 'm1' }) };
const request = (init: { method: string; body?: string }, client = 'client-a') =>
  new NextRequest(`https://social.example.com/api/social/media/m1?client=${client}`, init);
const save = (client?: string) =>
  PATCH(request({ method: 'PATCH', body: JSON.stringify({ alt: ' A vase ' }) }, client), ctx);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mediaService.setAlt).mockResolvedValue({ id: 'm1' } as never);
});

describe('the alt text of a picture in the library', () => {
  it.each(['draft', 'publish'])('can be saved by a member who may %s', async (permission) => {
    session.permissions = [permission];
    expect((await save()).status).toBe(200);
    const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
    expect(mediaService.setAlt).toHaveBeenCalledWith(scope, 'm1', 'A vase');
  });

  it('cannot be saved by a member who only looks, or for another client', async () => {
    session.permissions = ['view'];
    expect((await save()).status).toBe(404);
    session.permissions = ['publish'];
    expect((await save('client-b')).status).toBe(404);
    expect(mediaService.setAlt).not.toHaveBeenCalled();
  });

  it('gives a member who may only publish no right to delete the file', async () => {
    session.permissions = ['publish'];
    expect((await DELETE(request({ method: 'DELETE' }), ctx)).status).toBe(403);
    expect(mediaService.remove).not.toHaveBeenCalled();
  });
});
