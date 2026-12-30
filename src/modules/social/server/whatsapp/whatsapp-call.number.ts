import 'server-only';
import type { SocialWhatsAppConnection } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { isWhatsAppUserId } from '../../config/whatsapp';
import { whatsappChatRepository } from './whatsapp-chat.repository';

/**
 * The number that a team member can call this person from: the one the person last used, or another
 * one of the same client. Null when calls out are switched off, or when PodoCRM has the chat.
 */
export async function numberToCallFrom(chat: {
  id: string;
  organizationId: string;
  customerId: string | null;
  crmNumberId: string;
  waId: string;
}): Promise<SocialWhatsAppConnection | null> {
  if (chat.crmNumberId || isWhatsAppUserId(chat.waId)) return null;
  const numbers = await prisma.socialWhatsAppConnection.findMany({
    where: {
      organizationId: chat.organizationId,
      customerId: chat.customerId,
      callsEnabled: true,
      callsOutbound: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  if (numbers.length === 0) return null;
  const linked = await prisma.socialPodoCrmWhatsAppSync.findMany({
    where: { phoneNumberId: { in: numbers.map(({ phoneNumberId }) => phoneNumberId) } },
    select: { phoneNumberId: true },
  });
  const free = numbers.filter(
    ({ phoneNumberId }) => !linked.some((link) => link.phoneNumberId === phoneNumberId)
  );
  if (free.length < 2) return free[0] ?? null;
  const used = await whatsappChatRepository.lastInboundNumber(chat.id);
  return free.find(({ phoneNumberId }) => phoneNumberId === used) ?? free[0];
}
