import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ role: 'ADMIN', impersonatedBy: null as string | null }));
const service = vi.hoisted(() => ({
  status: vi.fn(),
  saveBuyer: vi.fn(),
  createOrder: vi.fn(),
  createSubscription: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/current-organization', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
}));
vi.mock('@/shared/server/access', async () => {
  const { HttpError } = await import('@/shared/server/http-error');
  return {
    requireRole: async () => {
      if (access.role === 'MEMBER') throw new HttpError(403, 'You do not have permission');
      return access;
    },
  };
});
vi.mock('@/modules/social/server/billing/billing.service', () => ({ billingService: service }));

import { PATCH, POST } from './route';

const patch = (body: object) =>
  PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }) as never);

describe('GST details on the billing page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(access, { role: 'ADMIN', impersonatedBy: null });
    service.status.mockResolvedValue({ buyerGstin: '22AAAAA0000A1Z5' });
  });

  it('are saved without choosing a plan', async () => {
    const res = await patch({ buyerGstin: ' 22aaaaa0000a1z5 ', placeOfSupply: 'Rajasthan' });
    expect(res.status).toBe(200);
    expect(service.saveBuyer).toHaveBeenCalledWith('org-1', {
      buyerGstin: '22AAAAA0000A1Z5',
      placeOfSupply: 'Rajasthan',
    });
    expect(service.createOrder).not.toHaveBeenCalled();
  });

  it('can be emptied, and refuse a GSTIN in the wrong format, at the checkout too', async () => {
    expect((await patch({ buyerGstin: null, placeOfSupply: null })).status).toBe(200);
    service.saveBuyer.mockClear();
    expect((await patch({ buyerGstin: 'abc' })).status).toBe(400);
    const checkout = await POST(
      new Request('http://localhost/x', {
        method: 'POST',
        body: JSON.stringify({ plan: 'solo', buyerGstin: 'abc' }),
      }) as never
    );
    expect(checkout.status).toBe(400);
    expect(service.saveBuyer).not.toHaveBeenCalled();
    expect(service.createSubscription).not.toHaveBeenCalled();
  });

  it('are for owners and admins of the workspace itself', async () => {
    access.role = 'MEMBER';
    expect((await patch({ buyerGstin: null })).status).toBe(403);
    Object.assign(access, { role: 'OWNER', impersonatedBy: 'admin-1' });
    expect((await patch({ buyerGstin: null })).status).toBe(403);
    expect(service.saveBuyer).not.toHaveBeenCalled();
  });
});
