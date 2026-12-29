import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ current: null as null | { agencyPreview?: boolean } }));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: async () => session.current,
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`goes to ${to}`);
  },
  useSearchParams: () => new URLSearchParams(),
}));

import LoginPage from './page';

const open = (searchParams: { next?: string; error?: string } = {}) =>
  LoginPage({ searchParams: Promise.resolve(searchParams) });

beforeEach(() => {
  session.current = {};
});

describe('login page with a client who is signed in', () => {
  it('goes on to the portal, or to the page they came for', async () => {
    await expect(open()).rejects.toThrow('goes to /portal');
    await expect(open({ next: '/portal/chat' })).rejects.toThrow('goes to /portal/chat');
  });

  it('stays for an error, a team address, a foreign address and a preview by the team', async () => {
    await expect(open({ error: 'portal-off' })).resolves.toBeTruthy();
    await expect(open({ next: '/dashboard/social' })).resolves.toBeTruthy();
    await expect(open({ next: '//evil.test/portal' })).resolves.toBeTruthy();
    session.current = { agencyPreview: true };
    await expect(open()).resolves.toBeTruthy();
    session.current = null;
    await expect(open()).resolves.toBeTruthy();
  });
});
