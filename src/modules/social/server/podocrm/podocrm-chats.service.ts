import 'server-only';
import { randomUUID } from 'node:crypto';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { PodoCrmWhatsAppSyncStatus } from '../../types/podocrm-whatsapp-sync';
import { assignNew } from '../assign/assign-engine';
import { freeLostAfterMove } from '../assign/assign-release';
import { portalEvents } from '../ops-portal/portal-events.service';
import { codReplyService } from '../whatsapp/cod-reply.service';
import { leadWhatsAppService } from '../whatsapp/lead-whatsapp.service';
import { isCrmOptOut } from '../whatsapp/opt-out';
import { orderFlowRepository } from '../whatsapp/order-flow.repository';
import { outboundSenderLabel } from '../whatsapp/outbound-message';
import { isTemporarySendError, UNCONFIRMED_SEND } from '../whatsapp/send-retry';
import { whatsappChatRepository } from '../whatsapp/whatsapp-chat.repository';
import { pickString, readSignedRequest, signedPost } from './podocrm-signed';
import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';
import { toStatus } from './podocrm-whatsapp-sync.service';

/*
 * The chats of the number that is linked with PodoCRM, in one client's inbox. PodoCRM has the
 * number's key: it brings each customer message here, and a reply written here goes out through it.
 */

/** PodoCRM waits for Meta's answer first. */
const SEND_TIMEOUT_MS = 25_000;
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Older than this, a status whose message we don't have will not find it any more. */
const STATUS_WAIT_MS = 60 * 60 * 1000;
const STATUSES = ['sent', 'delivered', 'read', 'failed'];

type Link = NonNullable<
  Awaited<ReturnType<typeof podoCrmWhatsAppSyncRepository.findByOrganization>>
>;

interface PodoCrmAnswer<T> {
  data?: T;
  message?: string;
  code?: string;
}

interface PartnerInbound {
  phone_number_id?: string;
  wamid?: string;
  from?: string;
  contact_name?: string | null;
  type?: string;
  /** What they wrote, the caption, or the file's name; empty when there is only the file. */
  text?: string | null;
  reply_to_wamid?: string | null;
  pressed_button?: boolean;
  sent_at?: string;
}

interface PartnerStatus {
  phone_number_id?: string;
  wamid?: string;
  status?: string;
  at?: string;
}

function post(link: Link, path: string, body: Record<string, unknown>, timeoutMs?: number) {
  return signedPost(
    link.podocrmBaseUrl,
    path,
    decrypt(link.syncSecret),
    { event_id: randomUUID(), phone_number_id: link.phoneNumberId, ...body },
    timeoutMs
  );
}

function dateOr(value: string | undefined, fallback: Date): Date {
  const date = value ? new Date(value) : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
}

/** True for a number that this app itself can send from. */
async function sendsFromHere(phoneNumberId: string): Promise<boolean> {
  if (getServerEnv().WHATSAPP_PHONE_NUMBER_ID === phoneNumberId) return true;
  const connection = await prisma.socialWhatsAppConnection.findUnique({
    where: { phoneNumberId },
    select: { id: true },
  });
  return Boolean(connection);
}

async function readAnswer<T>(response: Response): Promise<PodoCrmAnswer<T>> {
  return (await response.json().catch(() => ({}))) as PodoCrmAnswer<T>;
}

async function switchChats(link: Link, enabled: boolean) {
  let response: Response;
  try {
    response = await post(link, '/sync/whatsapp/chats', { enabled });
  } catch {
    throw new HttpError(502, 'PodoCRM could not be reached. Try again in a few minutes.');
  }
  const answer = await readAnswer<{ display_phone?: string; business_name?: string }>(response);
  if (response.ok) return answer.data ?? {};
  if (response.status === 401) {
    throw new HttpError(422, 'PodoCRM no longer accepts this pairing. Link it again with a new code.');
  }
  if (response.status === 404) {
    throw new HttpError(
      422,
      'PodoCRM does not know this yet. Either it has to be updated first, or the number is no longer there.'
    );
  }
  throw new HttpError(502, answer.message ?? 'PodoCRM could not switch the chats on.');
}

export const podoCrmChatsService = {
  /** Gives the inbox of the linked number to one client, or takes it away (null). */
  async setChatClient(
    organizationId: string,
    customerId: string | null
  ): Promise<PodoCrmWhatsAppSyncStatus> {
    const link = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!link) throw new HttpError(400, 'Link PodoCRM first.');
    if (!customerId) {
      await this.switchOff(organizationId);
      return toStatus(await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId));
    }
    const client = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!client) throw new HttpError(404, 'Client not found');
    const number = await switchChats(link, true);
    const saved = await podoCrmWhatsAppSyncRepository.setChatClient(organizationId, {
      chatCustomerId: customerId,
      chatNumberPhone: number.display_phone?.slice(0, 32) ?? null,
      chatNumberName: number.business_name?.slice(0, 255) ?? null,
    });
    await whatsappChatRepository.adoptCrmChats(organizationId, link.phoneNumberId, customerId);
    await whatsappChatRepository.moveCrmChats(organizationId, link.phoneNumberId, customerId);
    await freeLostAfterMove(prisma, organizationId, customerId);
    return toStatus(saved);
  },

  /** Off here at once. When PodoCRM can't hear it now, what it still sends is turned away. */
  async switchOff(organizationId: string): Promise<void> {
    const link = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!link?.chatCustomerId) return;
    await podoCrmWhatsAppSyncRepository.setChatClient(organizationId, { chatCustomerId: null });
    await switchChats(link, false).catch((error: Error) => {
      console.error(`[podocrm-chats] could not switch off in PodoCRM: ${error.message}`);
    });
  },

  /** A customer wrote to the linked number. */
  async receiveInbound(rawBody: string, signature: string | null): Promise<{ stored: boolean }> {
    const { body, link } = await readSignedRequest<PartnerInbound>(rawBody, signature);
    const { organizationId, phoneNumberId, chatCustomerId } = link;
    if (!chatCustomerId) throw new HttpError(410, 'Chats of this number are not shown here');
    const wamid = pickString(body.wamid);
    const waId = pickString(body.from)?.replace(/\D/g, '');
    if (!wamid || !waId) throw new HttpError(400, 'wamid and from are required');

    const type = pickString(body.type) ?? 'text';
    const text = pickString(body.text) ?? (type === 'image' ? '[Image]' : `[${type}]`);
    const timestamp = dateOr(body.sent_at, new Date());

    // Meta may have told us directly too.
    const known = await whatsappChatRepository.findMessageByWamid(wamid);
    const conversationId =
      known?.conversationId ??
      (
        await whatsappChatRepository.upsertConversation({
          organizationId,
          customerId: chatCustomerId,
          waId,
          contactName: pickString(body.contact_name) ?? null,
          preview: text,
          timestamp,
          inbound: true,
          crmNumberId: phoneNumberId,
        })
      ).id;
    const { message, isNew } = await whatsappChatRepository.claimMessage({
      organizationId,
      conversationId,
      wamid,
      direction: 'inbound',
      type,
      body: text,
      status: 'received',
      source: 'customer',
      phoneNumberId,
      timestamp,
    });
    const pressedButton = body.pressed_button === true;
    const optsOut = isCrmOptOut(text, pressedButton);
    if (optsOut) {
      await whatsappChatRepository.setOptedOut(conversationId, timestamp);
    }
    // Order messages go out from numbers that are connected here. On any other one a "no" is an
    // answer to PodoCRM's bot. Also for a repeated request: the first one may have stopped halfway.
    let codAnswerLost = false;
    if (await sendsFromHere(phoneNumberId)) {
      await codReplyService
        .record({
          organizationId,
          conversationId,
          waId,
          wamid,
          body: text,
          pressedButton,
          quotedWamid: pickString(body.reply_to_wamid) ?? null,
          phoneNumberId,
          sentAt: timestamp,
        })
        .catch((error: unknown) => {
          console.error(`[order-flows] could not record a COD answer, message ${wamid}`, error);
          codAnswerLost = true;
        });
    }
    if (isNew) {
      await whatsappChatRepository.addUnread(conversationId);
      void portalEvents.whatsappReceived({
        organizationId,
        phoneNumberId,
        waId,
        message: { id: message.id, text, type, createdAt: timestamp },
      });
      await leadWhatsAppService.onInbound(organizationId, waId, chatCustomerId);
      if (!optsOut) {
        void assignNew({ kind: 'whatsapp', id: conversationId, customerId: chatCustomerId });
      }
    }
    // PodoCRM then sends it again. Everything above is stored and done only once.
    if (codAnswerLost) throw new HttpError(503, 'Could not record an answer, send it again');
    return { stored: isNew };
  },

  /** Sent, delivered, read or failed, for a message that PodoCRM's number sent. */
  async receiveStatus(rawBody: string, signature: string | null): Promise<{ applied: boolean }> {
    const { body, link } = await readSignedRequest<PartnerStatus>(rawBody, signature);
    const wamid = pickString(body.wamid);
    const status = pickString(body.status)?.toLowerCase();
    if (!wamid || !status) throw new HttpError(400, 'wamid and status are required');
    if (!STATUSES.includes(status)) return { applied: false };

    const applied = await whatsappChatRepository.raiseMessageStatus(
      link.organizationId,
      wamid,
      status
    );
    if (applied) {
      await orderFlowRepository.updateMessageStatusByWamid(wamid, status);
      return { applied };
    }
    const known = await whatsappChatRepository.findMessageByWamid(wamid);
    const age = Date.now() - dateOr(body.at, new Date()).getTime();
    // It can overtake its own message: PodoCRM tries again after a 409.
    if (!known && age < STATUS_WAIT_MS) throw new HttpError(409, 'This message is not here yet');
    return { applied: false };
  },

  /** Someone answers in a chat that PodoCRM brought: the reply goes out from the linked number. */
  async reply(
    scope: ClientScope,
    conversationId: string,
    text: string,
    senderName: string | null
  ): Promise<{ messageId: string }> {
    const chat = await whatsappChatRepository.findConversationById(scope, conversationId);
    if (!chat) throw new HttpError(404, 'Conversation not found');
    const { organizationId } = scope;
    const link = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!chat.crmNumberId || link?.phoneNumberId !== chat.crmNumberId || !link.chatCustomerId) {
      throw new HttpError(422, 'The number of this chat is no longer linked with PodoCRM.');
    }
    if (!chat.lastInboundAt || Date.now() - chat.lastInboundAt.getTime() >= WINDOW_MS) {
      throw new HttpError(
        422,
        'This person has not written in the last 24 hours. Send them a template from PodoCRM.'
      );
    }

    let response: Response;
    try {
      response = await post(
        link,
        '/sync/whatsapp/send',
        { to: chat.waId, text, sender: { product: 'podo_social', user_name: senderName } },
        SEND_TIMEOUT_MS
      );
    } catch (error) {
      if (isTemporarySendError(error)) {
        throw new HttpError(502, 'PodoCRM could not be reached, so nothing was sent. Try again.');
      }
      throw new HttpError(502, UNCONFIRMED_SEND);
    }
    const answer = await readAnswer<{ wamid?: string; sent_at?: string }>(response);
    const wamid = answer.data?.wamid;
    if (!response.ok || !wamid) {
      console.error(`[podocrm-chats] reply not sent status=${response.status} code=${answer.code}`);
      if (response.ok || response.status >= 500) throw new HttpError(502, UNCONFIRMED_SEND);
      if (response.status === 401 || response.status === 404) {
        throw new HttpError(422, 'PodoCRM did not accept this reply. Link the number again.');
      }
      throw new HttpError(422, answer.message ?? 'PodoCRM did not send this reply.');
    }

    const timestamp = dateOr(answer.data?.sent_at, new Date());
    // PodoCRM also tells us about every message it sent, and that can be here first.
    if (!(await whatsappChatRepository.findMessageByWamid(wamid))) {
      await whatsappChatRepository.upsertConversation({
        organizationId,
        customerId: chat.customerId,
        waId: chat.waId,
        preview: text,
        timestamp,
        inbound: false,
        crmNumberId: chat.crmNumberId,
      });
      await whatsappChatRepository.createMessage({
        organizationId,
        conversationId: chat.id,
        wamid,
        direction: 'outbound',
        type: 'text',
        body: text,
        status: 'sent',
        source: 'podosocial',
        senderLabel: outboundSenderLabel(senderName),
        phoneNumberId: chat.crmNumberId,
        timestamp,
      });
    }
    return { messageId: wamid };
  },
};
