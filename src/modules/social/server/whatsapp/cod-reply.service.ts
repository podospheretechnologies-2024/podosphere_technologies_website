import 'server-only';
import type { SocialWhatsAppOrderMessage } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { clientLink } from '../../config/notifications';
import { socialSections } from '../../config/navigation';
import { isPlainCancel, readCodAnswer, type CodAnswer } from '../../lib/cod-reply';
import { cancelUnshippedCodOrder } from '../growth/shopify-order-cancel';
import { notificationService } from '../notifications/notification.service';
import { aboutClient } from '../notifications/post-reference';

/** Later than this a NO is about something else, or the parcel has left. */
const ANSWER_DAYS = 3;
const REACHED = ['sent', 'delivered', 'read'];

export interface CodReply {
  message: SocialWhatsAppOrderMessage;
  answer: CodAnswer;
  /** False when the NO may belong to another order or another question. It never cancels by itself. */
  certain: boolean;
}

/** One bell for owners, admins and the client's inbox team. Names the order, not the person. */
async function tellTeam(message: SocialWhatsAppOrderMessage, text: string): Promise<void> {
  const client = await prisma.socialCustomer.findUnique({
    where: { id: message.customerId },
    select: { name: true },
  });
  await notificationService.create({
    organizationId: message.organizationId,
    type: 'alert',
    customerId: message.customerId,
    content: aboutClient(client?.name, text),
    link: clientLink(socialSections.whatsapp.href, message.customerId),
  });
}

const setResult = (id: string, resultLabel: string) =>
  prisma.socialWhatsAppOrderMessage.update({
    where: { id },
    data: { resultLabel: resultLabel.slice(0, 120) },
  });

/** Records the answer. False when the same answer is already there, so a second NO does nothing. */
async function claim(
  message: SocialWhatsAppOrderMessage,
  answer: CodAnswer,
  resultLabel: string
): Promise<boolean> {
  const { count } = await prisma.socialWhatsAppOrderMessage.updateMany({
    where: { id: message.id, OR: [{ customerReply: null }, { customerReply: { not: answer } }] },
    data: { customerReply: answer, repliedAt: new Date(), resultLabel },
  });
  return count > 0;
}

export const codReplyService = {
  /**
   * Which COD question this message answers. Run it before any automatic answer goes out: the last
   * message the person got from us tells whether "No" is about the order or about the chat.
   */
  async find(input: {
    organizationId: string;
    conversationId: string;
    waId: string;
    body: string;
    /** The message they swiped to reply to, or whose button they pressed. */
    quotedWamid: string | null;
    sentAt: Date;
  }): Promise<CodReply | null> {
    // "CANCEL" alone also stops messages, so a person decides which of the two it was.
    const cancelWord = isPlainCancel(input.body);
    const answer = cancelWord ? 'no' : readCodAnswer(input.body);
    if (!answer) return null;

    const open = await prisma.socialWhatsAppOrderMessage.findMany({
      where: {
        organizationId: input.organizationId,
        phone: input.waId,
        flowKey: 'order_confirmed_cod',
        status: { in: REACHED },
        createdAt: { gte: new Date(input.sentAt.getTime() - ANSWER_DAYS * 86_400_000) },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    if (open.length === 0) return null;

    if (input.quotedWamid) {
      const quoted = open.find((message) => message.wamid === input.quotedWamid);
      return quoted ? { message: quoted, answer, certain: !cancelWord } : null;
    }

    const last = await prisma.whatsAppMessage.findFirst({
      where: { conversationId: input.conversationId, direction: 'outbound' },
      orderBy: { timestamp: 'desc' },
      select: { wamid: true },
    });
    const asked = last?.wamid ? open.find((message) => message.wamid === last.wamid) : undefined;
    const othersOpen = open.some((message) => message.id !== asked?.id && !message.customerReply);
    if (asked && !othersOpen) return { message: asked, answer, certain: !cancelWord };
    // An unclear YES changes nothing. An unclear NO must not get lost.
    const candidate = asked ?? open.find((message) => message.customerReply !== 'no');
    return answer === 'no' && candidate ? { message: candidate, answer, certain: false } : null;
  },

  /** Acts on it. Never throws: a chat message is stored and answered whatever happens here. */
  async apply({ message, answer, certain }: CodReply): Promise<void> {
    const order = message.orderLabel ?? 'an order';
    try {
      if (answer === 'yes') {
        const saidNo = message.customerReply === 'no';
        const label = saidNo ? 'Said NO, then YES: check the order' : 'Customer said YES';
        if ((await claim(message, 'yes', label)) && saidNo) {
          await tellTeam(message, `the customer of COD order ${order} first said NO and now says YES. Check the order in Shopify.`);
        }
        return;
      }

      if (!(await claim(message, 'no', 'Customer said NO: cancel it in Shopify'))) return;
      if (!certain) {
        await tellTeam(message, `a customer with COD order ${order} wrote NO. It is not clear which order or question it is about. Read the chat, then cancel the order in Shopify if needed.`);
        return;
      }

      const [flow, store] = await Promise.all([
        prisma.socialWhatsAppOrderFlow.findUnique({
          where: { id: message.flowId },
          select: { cancelOnNo: true },
        }),
        prisma.socialShopifyStore.findUnique({ where: { id: message.storeId } }),
      ]);
      if (!flow?.cancelOnNo || !store) {
        await tellTeam(message, `the customer said NO to COD order ${order}. Cancel it in Shopify before it ships.`);
        return;
      }

      const result = await cancelUnshippedCodOrder(store, message.orderId ?? '');
      if (result.done) {
        await setResult(message.id, 'Customer said NO: order cancelled');
        // Cancelled by somebody else before: nothing new to tell.
        if (!result.already) await tellTeam(message, `the customer said NO, so COD order ${order} was cancelled in Shopify.`);
        return;
      }
      if (result.asked) {
        await setResult(message.id, 'Customer said NO: cancel asked, check the order');
        await tellTeam(message, `the customer said NO to COD order ${order}. The cancel was sent, but ${result.reason}. Check the order.`);
        return;
      }
      await setResult(message.id, `Customer said NO, not cancelled: ${result.reason}`);
      await tellTeam(message, `the customer said NO to COD order ${order}, but it was not cancelled: ${result.reason}. Cancel it by hand if it has not shipped.`);
    } catch (error) {
      console.error(`[order-flows] COD answer failed message=${message.id}`, error);
    }
  },
};
