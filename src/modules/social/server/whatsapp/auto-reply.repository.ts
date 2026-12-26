import 'server-only';
import type { SocialWhatsAppAutoReply } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import type { SaveWhatsAppAutoReplyBody } from './auto-reply.schema';

type WriteData = SaveWhatsAppAutoReplyBody;

function toDb(data: WriteData) {
  return {
    name: data.name,
    matchType: data.matchType,
    pattern: data.pattern,
    caseSensitive: data.caseSensitive,
    replyType: data.replyType,
    replyText: data.replyType === 'text' ? data.replyText ?? null : null,
    templateName: data.replyType === 'template' ? data.templateName ?? null : null,
    templateLanguage: data.replyType === 'template' ? data.templateLanguage ?? null : null,
    templateVariables: data.replyType === 'template' ? data.templateVariables : [],
    businessHoursEnabled: data.businessHoursEnabled,
    businessHoursStart: data.businessHoursEnabled ? (data.businessHoursStart ?? null) : null,
    businessHoursEnd: data.businessHoursEnabled ? (data.businessHoursEnd ?? null) : null,
    businessHoursTimezone: data.businessHoursEnabled
      ? (data.businessHoursTimezone ?? null)
      : null,
    businessHoursDays: data.businessHoursEnabled ? data.businessHoursDays : [],
    priority: data.priority,
    active: data.active,
  };
}

/** A rule with the name of its client (null = the rule has no client). */
export type AutoReplyRow = SocialWhatsAppAutoReply & { customer: { name: string } | null };

const withClient = { customer: { select: { name: true } } } as const;

export const autoReplyRepository = {
  list(scope: ClientScope): Promise<AutoReplyRow[]> {
    return prisma.socialWhatsAppAutoReply.findMany({
      where: { ...scopeWhere(scope), deletedAt: null },
      include: withClient,
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  },

  findById(scope: ClientScope, id: string): Promise<SocialWhatsAppAutoReply | null> {
    return prisma.socialWhatsAppAutoReply.findFirst({
      where: { id, ...scopeWhere(scope), deletedAt: null },
    });
  },

  /**
   * The rules of the client whose number got the message. A rule without a client only counts on
   * a number without a client, never on a client's number.
   */
  listActiveForInbound(
    organizationId: string,
    customerId: string | null
  ): Promise<SocialWhatsAppAutoReply[]> {
    return prisma.socialWhatsAppAutoReply.findMany({
      where: { organizationId, customerId, active: true, deletedAt: null },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  },

  create(
    organizationId: string,
    customerId: string,
    data: WriteData
  ): Promise<AutoReplyRow> {
    return prisma.socialWhatsAppAutoReply.create({
      data: { organizationId, customerId, ...toDb(data) },
      include: withClient,
    });
  },

  update(id: string, data: WriteData): Promise<AutoReplyRow> {
    return prisma.socialWhatsAppAutoReply.update({
      where: { id },
      data: toDb(data),
      include: withClient,
    });
  },

  assignClient(id: string, customerId: string): Promise<AutoReplyRow> {
    return prisma.socialWhatsAppAutoReply.update({
      where: { id },
      data: { customerId },
      include: withClient,
    });
  },

  findClient(organizationId: string, customerId: string) {
    return prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true, name: true, whatsappAutoReplyEnabled: true },
    });
  },

  async setClientSwitch(
    organizationId: string,
    customerId: string,
    enabled: boolean
  ): Promise<boolean> {
    const changed = await prisma.socialCustomer.updateMany({
      where: {
        id: customerId,
        organizationId,
        deletedAt: null,
        whatsappAutoReplyEnabled: !enabled,
      },
      data: { whatsappAutoReplyEnabled: enabled },
    });
    return changed.count > 0;
  },

  softDelete(id: string): Promise<SocialWhatsAppAutoReply> {
    return prisma.socialWhatsAppAutoReply.update({
      where: { id },
      data: { deletedAt: new Date(), active: false },
    });
  },
};
