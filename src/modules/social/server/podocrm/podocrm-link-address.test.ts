import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'secret', encrypt: (v: string) => v }));
const env = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'http://localhost', ...env.value }),
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('./podocrm-whatsapp-sync.repository', () => ({
  podoCrmWhatsAppSyncRepository: {
    forgetOtherCompany: vi.fn(),
    takeNumber: vi.fn(),
    upsert: vi.fn(),
    markPinged: vi.fn(),
    findByOrganization: vi.fn(async () => null),
  },
}));

import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';
import { podoCrmWhatsAppSyncService } from './podocrm-whatsapp-sync.service';

const fetchMock = vi.fn();
const asked = () => fetchMock.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  vi.clearAllMocks();
  env.value = {};
  vi.stubGlobal('fetch', fetchMock);
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => undefined);
  }
  fetchMock.mockImplementation(async () =>
    Response.json({
      success: true,
      data: {
        sync_secret: 'made-up-secret',
        phone_number_id: 'pn-1',
        podocrm_company_id: '7',
        podocrm_base_url: 'https://old-address.test/api',
      },
    })
  );
});

describe('the PodoCRM address after pairing', () => {
  it('is the one that answered, not an older one that PodoCRM names', async () => {
    env.value = { PODOCRM_API_BASE_URL: 'https://crm.test/api/' };
    await podoCrmWhatsAppSyncService.link('org-1', 'PSL-AAAAA-BBBBB');
    expect(asked()).toEqual([
      'https://crm.test/api/sync/whatsapp/link',
      'https://crm.test/api/sync/whatsapp/ping',
    ]);
    expect(podoCrmWhatsAppSyncRepository.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ podocrmBaseUrl: 'https://crm.test/api', podocrmCompanyId: '7' })
    );
  });

  it('is rockitcrm.in when the server names none', async () => {
    await podoCrmWhatsAppSyncService.link('org-1', 'PSL-AAAAA-BBBBB');
    expect(asked()[0]).toBe('https://rockitcrm.in/api/sync/whatsapp/link');
  });
});
