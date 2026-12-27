import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { clientIp } from './client-ip';

const ip = (forwarded?: string) =>
  clientIp(new Headers(forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }));

describe('clientIp', () => {
  it('is the address our own proxy added, the last one', () => {
    expect(ip('192.0.2.1')).toBe('192.0.2.1');
    expect(ip('203.0.113.9, 198.51.100.4, 192.0.2.1')).toBe('192.0.2.1');
  });

  it('skips a second proxy on the same server', () => {
    expect(ip('192.0.2.1, 127.0.0.1')).toBe('192.0.2.1');
    expect(ip('2001:db8::1, ::ffff:127.0.0.1')).toBe('2001:db8::1');
  });

  it('is null when nothing is known', () => {
    expect(ip()).toBeNull();
    expect(ip('')).toBeNull();
    expect(ip('::1')).toBeNull();
  });
});
