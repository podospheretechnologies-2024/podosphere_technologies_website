import 'server-only';
import type { SocialWhatsAppOrderMessage } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { socialSections } from '../../config/navigation';
import { readCodAnswer, type CodAnswer } from '../../lib/cod-reply';
import { cancelUnshippedCodOrder } from '../growth/shopify-order-cancel';
import { notificationService } from '../notifications/notification.service';
import { aboutClient } from '../notifications/post-reference';

const DAY_MS = 86_400_000;
/** Later than this a NO never cancels by itself. */
const ANSWER_DAYS = 3;
/** Meta gives whole seconds, our own send times are exact. */
const CLOCK_SLACK_MS = 2_000;
/** Time to write YES after a NO by mistake. */
const CHANGE_OF_MIND_MS = 60_000;
/** An answer that could not be handled for this long is given up. */
const GIVE_UP_MS = 2 * DAY_MS;
const COD_QUESTION = 'order_confirmed_cod';
const REACHED = ['sent', 'delivered', 'read'];

export interface InboundReply {
  organizationId: string;
  conversationId: string;
  waId: string;
  body: string;
  pressedButton: boolean;
  /** The message they swiped to reply to, or whose button they pressed. */
  quotedWamid: string | null;
  /** The business number they wrote to. */
  phoneNumberId: string | null;
  sentAt: Date;
}

/**
 * Which COD question this message answers, and how surely. A question of another business number,
 * one sent after the reply, an old one, or one of several open orders is never a sure match.
 */
async function match(
  input: InboundReply
): Promise<{ message: SocialWhatsAppOrderMessage; answer: CodAnswer } | null> {
  const answer = readCodAnswer(input.body, input.pressedButton);
  if (!answer) return null;
  const until = new Date(input.sentAt.getTime() + CLOCK_SLACK_MS);
  const since = new Date(input.sentAt.getTime() - ANSWER_DAYS * DAY_MS);
  const byWamid = (wamid: string) =>
    prisma.socialWhatsAppOrderMessage.findFirst({
      where: { organizationId: input.organizationId, flowKey: COD_QUESTION, wamid },
    });

  if (input.quotedWamid) {
    const quoted = await byWamid(input.quotedWamid);
    if (!quoted) return null;
    const old = !quoted.sentAt || quoted.sentAt < since;
    return { message: quoted, answer: answer === 'no' && old ? 'unclear' : answer };
  }

  const last = await prisma.whatsAppMessage.findFirst({
    where: {
      conversationId: input.conversationId,
      direction: 'outbound',
      timestamp: { lte: until },
      ...(input.phoneNumberId ? { phoneNumberId: input.phoneNumberId } : {}),
    },
    orderBy: { timestamp: 'desc' },
    select: { wamid: true, phoneNumberId: true },
  });
  const asked = last?.wamid ? await byWamid(last.wamid) : null;
  const recent = await prisma.socialWhatsAppOrderMessage.findMany({
    where: {
      organizationId: input.organizationId,
      phone: input.waId,
      flowKey: COD_QUESTION,
      status: { in: REACHED },
      sentAt: { gte: since, lte: until },
    },
    orderBy: { sentAt: 'desc' },
    take: 20,
  });

  if (asked) {
    const sure =
      Boolean(input.phoneNumberId && last?.phoneNumberId === input.phoneNumberId) &&
      Boolean(asked.sentAt && asked.sentAt >= since) &&
      !recent.some((message) => message.id !== asked.id && !message.customerReply);
    if (sure) return { message: asked, answer };
  }
  // An unclear YES changes nothing. A plain NO must not get lost, whatever was written in between;
  // longer words count only right after the question.
  if (answer === 'yes') return null;
  const message =
    asked ?? (answer === 'no' ? recent.find((row) => row.customerReply !== 'no') : undefined);
  return message ? { message, answer: 'unclear' } : null;
}

const RECORDED: Record<CodAnswer, string> = {
  yes: 'Customer said YES',
  no: 'Customer said NO: cancel it in Shopify',
  unclear: 'Maybe a NO: read the chat',
};

/** An alert for the client's team, owners and admins. Names the order, not the person. */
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
    link: socialSections.whatsapp.href,
  });
}

/** Closes the answer, unless the customer has written another one meanwhile. */
async function finish(message: SocialWhatsAppOrderMessage, resultLabel: string): Promise<boolean> {
  const { count } = await prisma.socialWhatsAppOrderMessage.updateMany({
    where: { id: message.id, customerReply: message.customerReply, repliedAt: message.repliedAt },
    data: { resultLabel: resultLabel.slice(0, 120), replyHandledAt: new Date() },
  });
  return count > 0;
}

/** They wrote more after the NO, like "sorry, wrong button". */
async function wroteMore(message: SocialWhatsAppOrderMessage): Promise<boolean> {
  if (!message.phone || !message.repliedAt) return false;
  const later = await prisma.whatsAppMessage.findMany({
    where: {
      organizationId: message.organizationId,
      conversation: { waId: message.phone },
      direction: 'inbound',
      timestamp: { gt: message.repliedAt },
    },
    select: { body: true },
    take: 20,
  });
  return later.some(({ body }) => readCodAnswer(body) !== 'no');
}

async function handleNo(message: SocialWhatsAppOrderMessage, order: string): Promise<void> {
  const [flow, store] = await Promise.all([
    prisma.socialWhatsAppOrderFlow.findUnique({
      where: { id: message.flowId },
      select: { cancelOnNo: true },
    }),
    prisma.socialShopifyStore.findUnique({ where: { id: message.storeId } }),
  ]);
  if (!flow?.cancelOnNo || !store) {
    await tellTeam(message, `the customer said NO to COD order ${order}. Cancel it in Shopify before it ships.`);
    await finish(message, RECORDED.no);
    return;
  }

  if (await wroteMore(message)) {
    await tellTeam(message, `the customer said NO to COD order ${order} and then wrote more, so it was not cancelled. Read the chat, then cancel it in Shopify if that is what they want.`);
    await finish(message, 'Said NO, then wrote more: read the chat');
    return;
  }

  const result = await cancelUnshippedCodOrder(store, message.orderId ?? '', async () => {
    const now = await prisma.socialWhatsAppOrderMessage.findUnique({
      where: { id: message.id },
      select: { customerReply: true, flow: { select: { cancelOnNo: true } } },
    });
    return now?.customerReply === 'no' && now.flow.cancelOnNo;
  });
  if (result.done) {
    await tellTeam(message, `the customer said NO to COD order ${order}. It is cancelled in Shopify.`);
    if (!(await finish(message, 'Customer said NO: order cancelled'))) {
      await prisma.socialWhatsAppOrderMessage.update({
        where: { id: message.id },
        data: { resultLabel: 'Order cancelled, then the customer wrote again' },
      });
      await tellTeam(message, `the customer of COD order ${order} wrote again after it was cancelled. Read the chat.`);
    }
    return;
  }
  if (result.asked) {
    await tellTeam(message, `the customer said NO to COD order ${order}. The cancel was sent, but ${result.reason}. Check the order.`);
    await finish(message, 'Customer said NO: cancel asked, check the order');
    return;
  }
  // They changed their mind in this very moment; the newer answer is handled on its own.
  if (result.stopped) return;
  await tellTeam(message, `the customer said NO to COD order ${order}, but it was not cancelled: ${result.reason}. Cancel it by hand if it has not shipped.`);
  await finish(message, `Customer said NO, not cancelled: ${result.reason}`);
}

export const codReplyService = {
  /**
   * Records an answer to the COD question; the worker acts on it a minute later. Run it before any
   * automatic answer, which would become the last message the person got from us.
   */
  async record(input: InboundReply): Promise<void> {
    const found = await match(input);
    if (!found) return;
    const { message, answer } = found;
    if (answer === message.customerReply) return;
    // The NO is acted on already, or the worker will see that they wrote more.
    if (answer === 'unclear' && message.customerReply === 'no') return;

    // The team already heard about the NO, so it has to hear about the YES too.
    const undoesNo =
      answer === 'yes' && message.customerReply !== null && message.replyHandledAt !== null;
    await prisma.socialWhatsAppOrderMessage.updateMany({
      // Webhooks can arrive late: an older message never replaces a newer answer.
      where: { id: message.id, OR: [{ repliedAt: null }, { repliedAt: { lte: input.sentAt } }] },
      data: {
        customerReply: answer,
        repliedAt: input.sentAt,
        resultLabel: undoesNo ? 'Said NO, then YES: check the order' : RECORDED[answer],
        replyHandledAt: answer === 'yes' && !undoesNo ? new Date() : null,
      },
    });
  },

  /** Every minute, one run at a time. What fails is tried again in the next run. */
  async handleRecorded(now = new Date()): Promise<void> {
    const rows = await prisma.socialWhatsAppOrderMessage.findMany({
      where: {
        flowKey: COD_QUESTION,
        customerReply: { not: null },
        replyHandledAt: null,
        repliedAt: {
          gte: new Date(now.getTime() - GIVE_UP_MS),
          lte: new Date(now.getTime() - CHANGE_OF_MIND_MS),
        },
      },
      orderBy: { repliedAt: 'asc' },
      take: 50,
    });
    for (const message of rows) {
      const order = message.orderLabel ?? 'without a number';
      try {
        if (message.customerReply === 'no') {
          await handleNo(message, order);
        } else if (message.customerReply === 'yes') {
          await tellTeam(message, `the customer of COD order ${order} first said NO and now says YES. Check the order in Shopify.`);
          await finish(message, 'Said NO, then YES: check the order');
        } else {
          await tellTeam(message, `the customer of COD order ${order} may have said NO. Read the chat, and cancel the order in Shopify if that is what they want.`);
          await finish(message, RECORDED.unclear);
        }
      } catch (error) {
        console.error(`[order-flows] COD answer failed message=${message.id}`, error);
      }
    }
  },
};
