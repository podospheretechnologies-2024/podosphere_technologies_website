import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));

import { approvingClientOf, waitsForClientApproval } from './client-approval';

describe('waitsForClientApproval', () => {
  const since = new Date('2026-12-26T10:00:00Z');
  const before = new Date('2026-12-26T09:59:59Z');
  const after = new Date('2026-12-26T10:00:01Z');

  it('only holds posts made after the switch went on that the client has not approved', () => {
    expect(waitsForClientApproval({ createdAt: after, approvalStep: null }, since)).toBe(true);
    expect(waitsForClientApproval({ createdAt: since, approvalStep: null }, since)).toBe(true);
    expect(waitsForClientApproval({ createdAt: after, approvalStep: 'CLIENT' }, since)).toBe(true);
    expect(waitsForClientApproval({ createdAt: after, approvalStep: 'APPROVED' }, since)).toBe(
      false
    );
    expect(waitsForClientApproval({ createdAt: before, approvalStep: null }, since)).toBe(false);
  });

  it('holds nothing while the switch is off', () => {
    expect(waitsForClientApproval({ createdAt: after, approvalStep: null }, null)).toBe(false);
    expect(waitsForClientApproval({ createdAt: after, approvalStep: null }, undefined)).toBe(false);
  });
});

describe('approvingClientOf', () => {
  const approving = new Map([['a', { id: 'a', name: 'Brand A' }]]);

  it('names the one client who approves, and refuses a post shared with anyone else', () => {
    expect(approvingClientOf(['a', 'a'], approving)?.id).toBe('a');
    expect(approvingClientOf(['b', null], approving)).toBeNull();
    expect(() => approvingClientOf(['b', 'a'], approving)).toThrow('Brand A approves posts');
    expect(() => approvingClientOf(['a', null], approving)).toThrow('Brand A approves posts');
  });
});
