import { describe, expect, it } from 'vitest';
import { portalLoginHref, safePortalPath } from './portal-path';

describe('safePortalPath', () => {
  it.each([
    '/portal',
    '/portal/chat',
    '/portal/content/documents/d1',
    '/portal/content?month=2027-01',
  ])('keeps %s', (path) => expect(safePortalPath(path)).toBe(path));

  it.each([
    '//evil.test',
    '///evil.test/portal',
    '/\\evil.test',
    '\\\\evil.test',
    '/%2Fevil.test',
    '%2F%2Fevil.test',
    '/%5Cevil.test',
    'https://evil.test/portal',
    'javascript:alert(1)',
    ' /portal',
    '/portal.evil.test',
    '/portal@evil.test',
    '/portals',
    '/portal/..//evil.test',
    '/portal/../dashboard',
    '/portal/%2e%2e/dashboard',
    '/portal\\..\\..\\evil.test',
    '/portal/.\t./dashboard',
    '/dashboard',
    '',
    undefined,
    ['/portal'],
  ])('refuses %j', (value) => expect(safePortalPath(value)).toBeNull());

  it('gives nothing back that can leave this site', () => {
    for (const value of ['/portal//evil.test', '/portal/\\evil.test', '/portal/%2F%2Fevil.test']) {
      expect(new URL(safePortalPath(value)!, 'https://app.test').origin).toBe('https://app.test');
    }
  });
});

describe('portalLoginHref', () => {
  it('carries the page, and falls back to the start of the portal', () => {
    expect(portalLoginHref('/portal/content?month=2027-01')).toBe(
      '/login?next=%2Fportal%2Fcontent%3Fmonth%3D2027-01'
    );
    expect(portalLoginHref('//evil.test')).toBe('/login?next=%2Fportal');
    expect(portalLoginHref()).toBe('/login?next=%2Fportal');
  });
});
