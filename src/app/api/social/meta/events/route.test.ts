import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getClientScope, listAdNotices } = vi.hoisted(() => ({
  getClientScope: vi.fn(),
  listAdNotices: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/modules/social/server/meta-events/meta-event.service', () => ({
  metaEventService: { listAdNotices },
}));
vi.mock('@/shared/config/organization', () => ({ canUseAds: () => true }));
vi.mock('@/shared/server/client-scope', () => ({ getClientScope }));
vi.mock('@/shared/server/current-organization', () => ({ getCurrentOrganization: vi.fn() }));

import { NextRequest } from 'next/server';
import { HttpError } from '@/shared/server/http-error';
import { GET } from './route';

const get = (query: string) => GET(new NextRequest(`http://localhost/x${query}`));

describe('GET /api/social/meta/events', () => {
  beforeEach(() => vi.resetAllMocks());

  it('lists the notices of the signed-in scope, with the right of the Ads page', async () => {
    const scope = { organizationId: 'org-a', customerIds: ['c1'] };
    getClientScope.mockResolvedValue(scope);
    listAdNotices.mockResolvedValue([]);
    expect((await get('?object=ad_account')).status).toBe(200);
    expect(getClientScope).toHaveBeenCalledWith('ads_view');
    expect(listAdNotices).toHaveBeenCalledWith(scope);
  });

  it('gives nothing without that right, and no other kind of event', async () => {
    getClientScope.mockRejectedValueOnce(new HttpError(403, 'No'));
    expect((await get('?object=ad_account')).status).toBe(403);
    getClientScope.mockResolvedValue({ organizationId: 'org-a', customerIds: 'all' });
    expect((await get('?object=page')).status).toBe(400);
    expect(listAdNotices).not.toHaveBeenCalled();
  });
});
