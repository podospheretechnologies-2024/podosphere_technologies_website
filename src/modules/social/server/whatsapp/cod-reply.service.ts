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
/** A NO that reached us or is handled later than this never cancels: a correction may be on its way. */
const LATE_DELIVERY_MS = 5 * 60_000;
const LATE_HANDLING_MS = DAY_MS;
const COD_QUESTION = 'order_confirmed_cod';
const REACHED = ['sent', 'delivered', 'read'];

export interface InboundReply {
  organizationId: string;
  conversationId: string;
  waId: string;
  wamid: string;
  body: string;
  pressedButton: boolean;
  /** The message they swiped to reply to, or whose button they pressed. */
  quotedWamid: string | null;
  /** The business number they wrote to. */
  phoneNumberId: string | null;
  sentAt: Date;
}

export const isButton = (type: string): boolean => type === 'button' || type === 'interactive';

/**
 * Which COD question this message answers, and how surely. A question of another business number,
 * one sent after the reply, an old one, or one of several open orders is never a sure match.
 */
async function match(
  input: InboundReply
): Promise<{ message: SocialWhatsAppOrderMessage; answer: CodAnswer; tell?: boolean } | null> {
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
  // A YES that is not sure cannot cancel anything, but it may take back a NO the team knows of.
  if (answer === 'yes') {
    const saidNo = [asked, ...recent].find((row) => row?.customerReply && row.customerReply !== 'yes');
    return saidNo ? { message: saidNo, answer, tell: true } : null;
  }
  // A plain NO must not get lost, whatever was written in between;
  // longer words count only right after the question.
  const message =
    asked ?? (answer === 'no' ? recent.find((row) => row.customerReply !== 'no') : undefined);
  return message ? { message, answer: 'unclear' } : null;
}

const TAKEN_BACK = 'Said NO, then YES: check the order';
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

/** Closes the answer. If a YES came while the team was being told of the NO, they hear of it next. */
async function finish(message: SocialWhatsAppOrderMessage, resultLabel: string): Promise<void> {
  const { count } = await prisma.socialWhatsAppOrderMessage.updateMany({
    where: { id: message.id, customerReply: message.customerReply, repliedAt: message.repliedAt },
    data: { resultLabel: resultLabel.slice(0, 120), replyHandledAt: new Date() },
  });
  if (count > 0 || message.customerReply === 'yes') return;
  await prisma.socialWhatsAppOrderMessage.updateMany({
    where: { id: message.id, customerReply: 'yes' },
    data: { resultLabel: TAKEN_BACK, replyHandledAt: null },
  });
}

/** Anything but another NO, like "sorry, wrong button". WhatsApp's times are whole seconds. */
async function wroteMore(
  message: SocialWhatsAppOrderMessage,
  reply: { conversationId: string }
): Promise<boolean> {
  const later = await prisma.whatsAppMessage.findMany({
    where: {
      conversationId: reply.conversationId,
      direction: 'inbound',
      timestamp: { gte: message.repliedAt! },
      NOT: { wamid: message.replyWamid },
    },
    select: { body: true, type: true },
    take: 50,
  });
  return later.some(({ body, type }) => readCodAnswer(body, isButton(type)) !== 'no');
}

async function handleNo(message: SocialWhatsAppOrderMessage, order: string, now: Date): Promise<void> {
  const [flow, store, reply] = await Promise.all([
    prisma.socialWhatsAppOrderFlow.findUnique({
      where: { id: message.flowId },
      select: { cancelOnNo: true },
    }),
    prisma.socialShopifyStore.findUnique({ where: { id: message.storeId } }),
    prisma.whatsAppMessage.findUnique({
      where: { wamid: message.replyWamid ?? '' },
      select: { conversationId: true, createdAt: true },
    }),
  ]);
  if (!flow?.cancelOnNo || !store) {
    await tellTeam(message, `the customer said NO to COD order ${order}. Cancel it in Shopify before it ships.`);
    await finish(message, RECORDED.no);
    return;
  }

  const wroteAt = message.repliedAt!.getTime();
  if (
    !reply ||
    reply.createdAt.getTime() - wroteAt > LATE_DELIVERY_MS ||
    now.getTime() - wroteAt > LATE_HANDLING_MS
  ) {
    await tellTeam(message, `the customer said NO to COD order ${order}, but the message reached us late, so it was not cancelled. Read the chat, then cancel it in Shopify before it ships.`);
    await finish(message, RECORDED.no);
    return;
  }
  // A late delivery gets its minute too.
  if (now.getTime() - reply.createdAt.getTime() < CHANGE_OF_MIND_MS) return;
  if (await wroteMore(message, reply)) {
    await tellTeam(message, `the customer said NO to COD order ${order} and then wrote more, so it was not cancelled. Read the chat, then cancel it in Shopify if that is what they want.`);
    await finish(message, 'Said NO, then wrote more: read the chat');
    return;
  }

  const result = await cancelUnshippedCodOrder(store, message.orderId ?? '', async () => {
    const row = await prisma.socialWhatsAppOrderMessage.findUnique({
      where: { id: message.id },
      select: { customerReply: true, flow: { select: { cancelOnNo: true } } },
    });
    return row?.customerReply === 'no' && row.flow.cancelOnNo && !(await wroteMore(message, reply));
  });
  if (result.done) {
    await tellTeam(message, `the customer said NO to COD order ${order}. It is cancelled in Shopify.`);
    if (await wroteMore(message, reply)) {
      await tellTeam(message, `the customer of COD order ${order} wrote again while it was being cancelled. Read the chat.`);
    }
    await finish(message, 'Customer said NO: order cancelled');
    return;
  }
  if (result.asked) {
    await tellTeam(message, `the customer said NO to COD order ${order}. The cancel was sent, but ${result.reason}. Check the order.`);
    await finish(message, 'Customer said NO: cancel asked, check the order');
    return;
  }
  // They wrote again, or the switch went off, in this very moment: the next run looks at it afresh.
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
    const { message, answer, tell } = found;
    // A repeated delivery, or the same answer again. A second unclear message is read like the first.
    if (message.replyWamid === input.wamid) return;
    if (answer === message.customerReply && !(answer === 'unclear' && message.replyHandledAt)) return;
    // The NO is acted on already, or the worker will see that they wrote more.
    if (answer === 'unclear' && message.customerReply === 'no') return;

    // The team already heard about the NO, so it has to hear about the YES too.
    const undoesNo =
      answer === 'yes' && message.customerReply !== null && (tell || message.replyHandledAt !== null);
    await prisma.socialWhatsAppOrderMessage.updateMany({
      // Webhooks can arrive late: an older message never replaces a newer answer.
      where: { id: message.id, OR: [{ repliedAt: null }, { repliedAt: { lte: input.sentAt } }] },
      data: {
        customerReply: answer,
        repliedAt: input.sentAt,
        replyWamid: input.wamid,
        resultLabel: undoesNo ? TAKEN_BACK : RECORDED[answer],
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
        repliedAt: { lte: new Date(now.getTime() - CHANGE_OF_MIND_MS) },
      },
      orderBy: { repliedAt: 'asc' },
      take: 50,
    });
    for (const message of rows) {
      const order = message.orderLabel ?? 'without a number';
      try {
        if (message.customerReply === 'no') {
          await handleNo(message, order, now);
        } else if (message.customerReply === 'yes') {
          await tellTeam(message, `the customer of COD order ${order} first said NO and now says YES. Check the order in Shopify.`);
          await finish(message, TAKEN_BACK);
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
