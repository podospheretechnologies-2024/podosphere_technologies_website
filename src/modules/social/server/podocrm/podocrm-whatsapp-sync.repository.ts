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

  /** PodoCRM keeps one pairing per number, the newest: chats of an older one must not come here. */
  async takeNumber(organizationId: string, phoneNumberId: string) {
    await prisma.socialPodoCrmWhatsAppSync.updateMany({
      where: { phoneNumberId, organizationId: { not: organizationId } },
      data: { chatCustomerId: null },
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
        // PodoCRM starts a new pairing with its chats off, and it can be for another number.
        chatCustomerId: null,
        chatNumberPhone: null,
        chatNumberName: null,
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

  setChatClient(
    organizationId: string,
    data: {
      chatCustomerId: string | null;
      chatNumberPhone?: string | null;
      chatNumberName?: string | null;
    }
  ) {
    return prisma.socialPodoCrmWhatsAppSync.update({ where: { organizationId }, data });
  },

  delete(organizationId: string) {
    return prisma.socialPodoCrmWhatsAppSync.deleteMany({ where: { organizationId } });
  },
};
