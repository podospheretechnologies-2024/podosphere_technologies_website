import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Session = { mustChangePassword: boolean; agencyPreview?: boolean };
const state = vi.hoisted(() => ({ session: null as Session | null, hasPassword: true }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`goes to ${to}`);
  },
  useRouter: () => ({}),
}));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: async () => state.session,
}));
vi.mock('@/modules/social/server/portal/portal-auth.service', () => ({
  portalAuthService: { hasPassword: async () => state.hasPassword },
}));
vi.mock('@/shared/server/org-branding', () => ({
  resolveOrgBranding: async () => null,
  brandingFromOrg: () => ({ portalTitle: 'Portal', primaryColor: '#111', logoUrl: null }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { organization: { findUnique: async () => ({ name: 'Agency', slug: 'agency' }) } },
}));

import ChangePortalPasswordPage from './page';

const page = async () => renderToStaticMarkup(await ChangePortalPasswordPage());

beforeEach(() => {
  state.session = { mustChangePassword: false };
  state.hasPassword = true;
});

describe('password page of the portal', () => {
  it('changes a password with the one in use', async () => {
    const out = await page();
    expect(out).toContain('Change your password');
    expect(out).toContain('name="currentPassword"');
    expect(out).toContain('href="/portal"');
  });

  it('asks only for a new one after a temporary password, with no way round it', async () => {
    state.session = { mustChangePassword: true };
    const out = await page();
    expect(out).toContain('Set your own password');
    expect(out).not.toContain('name="currentPassword"');
    expect(out).not.toContain('href="/portal"');
  });

  it('says what to do without a password, and that the team cannot change it', async () => {
    state.hasPassword = false;
    expect(await page()).toMatch(/you have no password yet(?!.*<form)/);
    state.session = { mustChangePassword: true, agencyPreview: true };
    expect(await page()).toMatch(/Only they can change their password(?!.*<form)/);
  });

  it('opens the client side of the login when nobody is signed in', async () => {
    state.session = null;
    await expect(page()).rejects.toThrow('goes to /login?next=%2Fportal');
  });
});
