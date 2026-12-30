import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { whatsAppNumberLabel } from '../../config/whatsapp';
import { alertAboutChat } from '../notifications/chat-alert';
import { whatsappChatRepository } from './whatsapp-chat.repository';

/** A customer called and nobody took it: the chat is unread, and the team hears of it. */
export async function noteMissedCall(conversationId: string): Promise<void> {
  try {
    await whatsappChatRepository.addMissedCall(conversationId);
    const chat = await prisma.whatsAppConversation.findUnique({
      where: { id: conversationId },
      select: {
        organizationId: true,
        customerId: true,
        assigneeId: true,
        contactName: true,
        waId: true,
      },
    });
    if (!chat) return;
    const { organizationId, customerId, assigneeId } = chat;
    await alertAboutChat(
      {
        organizationId,
        customerId,
        type: 'missed_call',
        content: `Missed WhatsApp call from ${chat.contactName || whatsAppNumberLabel(chat.waId)}.`,
        link: `/dashboard/social/whatsapp?chat=${conversationId}`,
        email: false,
      },
      { assigneeId }
    );
  } catch (error) {
    console.error(`[wa-call] missed call in chat ${conversationId}: nobody was told`, error);
  }
}
