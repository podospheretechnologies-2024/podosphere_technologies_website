import 'server-only';
import { prisma } from '@/shared/lib/prisma';

/**
 * A number whose chats PodoCRM brings to one client's inbox here. PodoCRM sends the replies, answers
 * by itself and makes the leads, so nothing automatic goes out from here on that number.
 */
export interface CrmChatLink {
  organizationId: string;
  /** The client whose inbox shows the chats. */
  customerId: string;
  crmNumberId: string;
}

/** Null when the number is not linked, or its chats are not shown here. */
export async function crmChatLink(
  phoneNumberId: string | null | undefined,
  organizationId?: string
): Promise<CrmChatLink | null> {
  if (!phoneNumberId) return null;
  const row = await prisma.socialPodoCrmWhatsAppSync.findFirst({
    where: {
      phoneNumberId,
      chatCustomerId: { not: null },
      ...(organizationId ? { organizationId } : {}),
    },
    select: { organizationId: true, chatCustomerId: true },
  });
  if (!row?.chatCustomerId) return null;
  return {
    organizationId: row.organizationId,
    customerId: row.chatCustomerId,
    crmNumberId: phoneNumberId,
  };
}
