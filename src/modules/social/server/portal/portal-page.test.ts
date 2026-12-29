import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-podo-portal-path': '/portal/content/documents/d1' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`goes to ${to}`);
  },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/shared/server/portal-session', () => ({ getPortalSessionOrNull: async () => null }));
vi.mock('@/shared/server/org-branding', () => ({}));
vi.mock('./portal-tabs.service', () => ({ portalTabsService: {} }));

import { requirePortalPage } from './portal-page';

describe('requirePortalPage', () => {
  it('keeps the page a client wanted while they sign in', async () => {
    await expect(requirePortalPage('content')).rejects.toThrow(
      'goes to /login?next=%2Fportal%2Fcontent%2Fdocuments%2Fd1'
    );
  });
});
