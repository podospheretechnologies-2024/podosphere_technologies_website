import { expect, it } from 'vitest';
import { portalConnectErrorText } from './portal-connect';

it('shows only known texts after a failed connection', () => {
  expect(portalConnectErrorText(undefined)).toBeNull();
  expect(portalConnectErrorText('expired')).toMatch(/expired/);
  for (const code of ['Call this number', 'toString', '__proto__']) {
    expect(portalConnectErrorText(code)).toBe('Could not connect the account. Please try again.');
  }
});
