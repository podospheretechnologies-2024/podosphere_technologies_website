import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { PORTAL_PATH_HEADER } from './modules/social/lib/portal-path';
import { proxy } from './proxy';

describe('proxy', () => {
  it('tells a portal page its own address, whatever the browser sent', () => {
    const response = proxy(
      new NextRequest('http://app.test/portal/content?month=2027-01', {
        headers: { [PORTAL_PATH_HEADER]: '//evil.test' },
      })
    );
    expect(response.headers.get(`x-middleware-request-${PORTAL_PATH_HEADER}`)).toBe(
      '/portal/content?month=2027-01'
    );
  });
});
