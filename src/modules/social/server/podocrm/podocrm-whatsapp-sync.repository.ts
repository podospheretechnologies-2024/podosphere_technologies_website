import 'server-only';
import { prisma } from '@/shared/lib/prisma';

export const podoCrmWhatsAppSyncRepository = {
  findByOrganization(organizationId: string) {
    return prisma.socialPodoCrmWhatsAppSync.findUnique({ where: { organizationId } });
  },

  listAll() {
    return prisma.socialPodoCrmWhatsAppSync.findMany();
  },

  findByPhoneNumberId(phoneNumberId: string) {
    return prisma.socialPodoCrmWhatsAppSync.findMany({ where: { phoneNumberId } });
  },

  /**
   * Another PodoCRM company starts from nothing: the choice of whose leads go is made again, and
   * leads the company before already has don't count as sent (see goesByItself).
   */
  async forgetOtherCompany(organizationId: string, podocrmCompanyId: string) {
    await prisma.socialPodoCrmWhatsAppSync.deleteMany({
      where: { organizationId, podocrmCompanyId: { not: podocrmCompanyId } },
    });
  },

  upsert(input: {
    organizationId: string;
    syncSecret: string;
    phoneNumberId: string;
    podocrmCompanyId: string;
    podocrmBaseUrl: string;
  }) {
    return prisma.socialPodoCrmWhatsAppSync.upsert({
      where: { organizationId: input.organizationId },
      create: {
        organizationId: input.organizationId,
        syncSecret: input.syncSecret,
        phoneNumberId: input.phoneNumberId,
        podocrmCompanyId: input.podocrmCompanyId,
        podocrmBaseUrl: input.podocrmBaseUrl,
        linkedAt: new Date(),
      },
      update: {
        syncSecret: input.syncSecret,
        phoneNumberId: input.phoneNumberId,
        podocrmCompanyId: input.podocrmCompanyId,
        podocrmBaseUrl: input.podocrmBaseUrl,
        linkedAt: new Date(),
        lastPingAt: null,
      },
    });
  },

  markPinged(organizationId: string) {
    return prisma.socialPodoCrmWhatsAppSync.update({
      where: { organizationId },
      data: { lastPingAt: new Date() },
    });
  },

  setLeadScope(organizationId: string, leadScope: string) {
    return prisma.socialPodoCrmWhatsAppSync.update({
      where: { organizationId },
      data: { leadScope, leadScopeSetAt: new Date() },
    });
  },

  delete(organizationId: string) {
    return prisma.socialPodoCrmWhatsAppSync.deleteMany({ where: { organizationId } });
  },
};
