import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { signLinkRequest, signSsoToken, verifyLinkRequest, verifySsoToken } from './link-signature';

const SECRET = 'a'.repeat(64);
const claims = {
  iss: 'podo-portal',
  aud: 'podo-social',
  sub: '42',
  email: 'staff@example.com',
  name: 'Staff',
  role: 'employee',
};

describe('SSO token', () => {
  it('round-trips', () => {
    const now = 1_800_000_000;
    const token = signSsoToken(SECRET, claims, 60, now);
    expect(verifySsoToken(SECRET, token, 'podo-social', now + 10)?.email).toBe('staff@example.com');
  });

  it('rejects expiry, wrong audience, wrong secret and tampering', () => {
    const now = 1_800_000_000;
    const token = signSsoToken(SECRET, claims, 60, now);
    expect(verifySsoToken(SECRET, token, 'podo-social', now + 61)).toBeNull();
    expect(verifySsoToken(SECRET, token, 'rockit-crm', now)).toBeNull();
    expect(verifySsoToken('b'.repeat(64), token, 'podo-social', now)).toBeNull();
    const [body, sig] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), role: 'admin' })
    ).toString('base64url');
    expect(verifySsoToken(SECRET, `${forged}.${sig}`, 'podo-social', now)).toBeNull();
  });

  it('rejects long-lived tokens', () => {
    const now = 1_800_000_000;
    expect(verifySsoToken(SECRET, signSsoToken(SECRET, claims, 3600, now), 'podo-social', now)).toBeNull();
  });
});

describe('signed server calls', () => {
  it('verifies inside the window and rejects outside or on change', () => {
    const now = 1_800_000_000;
    const { timestamp, signature } = signLinkRequest(SECRET, 'POST', '/api/link/ops-portal/clients', '{"a":1}', now);
    const input = { method: 'POST', path: '/api/link/ops-portal/clients', rawBody: '{"a":1}', timestamp, signature };
    expect(verifyLinkRequest(SECRET, input, now + 100)).toBe(true);
    expect(verifyLinkRequest(SECRET, input, now + 301)).toBe(false);
    expect(verifyLinkRequest(SECRET, { ...input, rawBody: '{"a":2}' }, now)).toBe(false);
    expect(verifyLinkRequest(SECRET, { ...input, path: '/api/other' }, now)).toBe(false);
    expect(verifyLinkRequest(SECRET, { ...input, signature: null }, now)).toBe(false);
  });
});
