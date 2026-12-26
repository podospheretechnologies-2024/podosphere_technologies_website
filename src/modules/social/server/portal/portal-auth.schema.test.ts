import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createPortalApproverSchema, updatePortalApproverSchema } from './portal-auth.schema';

const login = { email: 'client@example.com', name: 'Client' };

describe('phone of a portal login', () => {
  it('keeps the digits of a full number', () => {
    expect(createPortalApproverSchema.parse({ ...login, phone: '+91 98000-00001' }).phone).toBe(
      '919800000001'
    );
  });

  it('can be left out or emptied', () => {
    expect(createPortalApproverSchema.parse(login).phone).toBeUndefined();
    expect(updatePortalApproverSchema.parse({ phone: null }).phone).toBeNull();
    expect(updatePortalApproverSchema.parse({ phone: ' ' }).phone).toBeNull();
  });

  it('refuses a number that is too short or has no digits, instead of dropping it', () => {
    for (const phone of ['123', 'abc', '1234567890123456']) {
      const added = createPortalApproverSchema.safeParse({ ...login, phone });
      const changed = updatePortalApproverSchema.safeParse({ phone });
      expect(added.success || changed.success, phone).toBe(false);
    }
  });
});
