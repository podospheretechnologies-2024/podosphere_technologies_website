import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token-1' }));

const leadFindUnique = vi.fn();
const leadCreate = vi.fn();
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialLead: {
      findUnique: (...args: unknown[]) => leadFindUnique(...args),
      create: (...args: unknown[]) => leadCreate(...args),
    },
    socialWhatsAppLeadFlow: { findFirst: vi.fn().mockResolvedValue(null) },
    socialWhatsAppConnection: {
      findFirst: vi.fn().mockResolvedValue({
        phoneNumberId: 'phone-1',
        wabaId: 'waba-1',
        accessToken: 'encrypted',
      }),
    },
  },
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { newLead: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));
vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({ podoCrmWhatsAppSyncService: {} }));

import { organizationScope } from '@/shared/server/client-scope';
import { leadWhatsAppService } from './lead-whatsapp.service';
import { whatsappService } from './whatsapp.service';

const USER_ID = 'US.13491208655302741918';

describe('a WhatsApp contact without a phone number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    leadFindUnique.mockResolvedValue(null);
    leadCreate.mockResolvedValue({ id: 'lead-1', organizationId: 'org-1', customerId: null });
  });

  it('becomes a lead without a made-up phone number', async () => {
    await leadWhatsAppService.onAdChat({
      organizationId: 'org-1',
      customerId: null,
      waId: USER_ID,
      contactName: 'Sheena',
      referral: { headline: 'Offer' },
    });

    expect(leadCreate.mock.calls[0][0].data).toMatchObject({
      externalId: USER_ID,
      phone: null,
      waId: null,
    });
  });

  it('is refused on send with a clear reason, before any call to Meta', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      whatsappService.send(organizationScope('org-1', null), {
        type: 'text',
        to: USER_ID,
        text: 'Hi',
      })
    ).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
