import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));

import { isPortalDuplicate, isPortalManaged } from './ops.service';

const mirrored = { externalSource: 'ops_portal', socialCustomerId: 'c1' };
const hand = { externalSource: null, socialCustomerId: 'c1' };

describe('desk rows and the portal link', () => {
  const linked = { linked: true, mirrored: new Set(['c1']) };
  const unlinked = { linked: false, mirrored: new Set<string>() };

  it('mirrored rows are read-only and hand twins are duplicates only while linked', () => {
    expect(isPortalManaged(mirrored, linked)).toBe(true);
    expect(isPortalDuplicate(hand, linked)).toBe(true);
    expect(isPortalManaged(mirrored, unlinked)).toBe(false);
    expect(isPortalDuplicate(hand, unlinked)).toBe(false);
  });

  it('a hand row for another or no client is not a duplicate', () => {
    expect(isPortalDuplicate({ ...hand, socialCustomerId: 'c2' }, linked)).toBe(false);
    expect(isPortalDuplicate({ ...hand, socialCustomerId: null }, linked)).toBe(false);
  });
});
