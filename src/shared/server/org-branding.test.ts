import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));

import { isAppHost } from './org-branding';

it('knows the address of the app itself from an agency’s own address', () => {
  expect(isAppHost('social.example.com')).toBe(true);
  expect(isAppHost('Social.example.com:443')).toBe(true);
  expect(isAppHost(null)).toBe(true);
  expect(isAppHost('127.0.0.1:3100')).toBe(true);
  expect(isAppHost('agency.social.example.com')).toBe(false);
  expect(isAppHost('portal.agency.example')).toBe(false);
});
