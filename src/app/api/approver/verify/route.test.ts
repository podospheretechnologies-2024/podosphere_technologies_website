import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/social/server/approvals/approval.service', () => ({
  approvalService: { verifyApproverLink: vi.fn(), createPortalSession: vi.fn() },
}));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: vi.fn(),
  setPortalSessionCookie: vi.fn(),
}));

import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { GET, POST } from './route';

const URL_BASE = 'https://app.test/api/approver/verify';
const target = (response: Response) => {
  const url = new URL(response.headers.get('location')!);
  return `${url.pathname}${url.search}`;
};
const redeem = async (fields: Record<string, string>) =>
  target(await POST(new Request(URL_BASE, { method: 'POST', body: new URLSearchParams(fields) })));

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://app.test');
  vi.mocked(approvalService.verifyApproverLink).mockResolvedValue({
    approverId: 'a',
    organizationId: 'org-a',
    customerId: 'client-a',
    mustChangePassword: false,
  });
});

describe('sign-in link', () => {
  it('keeps the calendar of a reminder through the confirm page', async () => {
    const open = async (query: string) =>
      target(await GET(new Request(`${URL_BASE}?token=t${query}`)));
    expect(await open('&open=calendar')).toBe('/approver/verify?token=t&open=calendar');
    expect(await open('')).toBe('/approver/verify?token=t');
    expect(await open('&open=//evil.test')).toBe('/approver/verify?token=t');
  });

  it('lands on the waiting posts, otherwise on the first tab', async () => {
    expect(await redeem({ token: 't', open: 'calendar' })).toBe('/portal/content?show=waiting');
    expect(await redeem({ token: 't' })).toBe('/portal');
    expect(await redeem({ token: 't', open: 'https://evil.test' })).toBe('/portal');
  });
});
