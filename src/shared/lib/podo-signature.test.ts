import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildSignature } from './podo-signature';

describe('buildSignature', () => {
  it('is t=<unix seconds>,v1=<HMAC-SHA256 of "t.body">', () => {
    const body = '{"id":"1","event":"link.test"}';
    const expected = createHmac('sha256', 'whsec_test').update(`1798027200.${body}`).digest('hex');
    expect(buildSignature('whsec_test', body, 1_798_027_200_999)).toBe(
      `t=1798027200,v1=${expected}`
    );
  });

  it('changes with the secret and the body', () => {
    const at = 1_798_027_200_000;
    expect(buildSignature('a', '{}', at)).not.toBe(buildSignature('b', '{}', at));
    expect(buildSignature('a', '{}', at)).not.toBe(buildSignature('a', '{ }', at));
  });
});
