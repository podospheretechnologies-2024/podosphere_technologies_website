import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ WHATSAPP_PHONE_NUMBER_ID: 'env-number' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialWhatsAppConnection: { findFirst: vi.fn(), findUnique: vi.fn() },
    user: { findFirst: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { agencyPhoneNumberId } from './agency-number';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

describe('agency number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialWhatsAppConnection.findFirst.mockResolvedValue(null);
    db.socialWhatsAppConnection.findUnique.mockResolvedValue(null);
    db.user.findFirst.mockResolvedValue({ id: 'admin' });
  });

  it('prefers the agency-shared connection, else the operator’s env number', async () => {
    await expect(agencyPhoneNumberId('org-a')).resolves.toBe('env-number');
    db.socialWhatsAppConnection.findFirst.mockResolvedValue({ phoneNumberId: 'shared' });
    await expect(agencyPhoneNumberId('org-a')).resolves.toBe('shared');
  });

  it.each([
    ['a client’s line', { organizationId: 'org-a', customerId: 'client-1' }],
    ['another organization’s number', { organizationId: 'org-b', customerId: null }],
  ])('never uses the env number once it is %s', async (_label, row) => {
    db.socialWhatsAppConnection.findUnique.mockResolvedValue(row);
    await expect(agencyPhoneNumberId('org-a')).resolves.toBeNull();
    expect(db.socialWhatsAppConnection.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { phoneNumberId: 'env-number' } })
    );
  });

  it('gives no env number to an ordinary organization', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(agencyPhoneNumberId('org-a')).resolves.toBeNull();
  });
});
