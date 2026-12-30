import 'server-only';
import { createHmac } from 'node:crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { isWhatsAppUserId } from '../../config/whatsapp';
import { assignNew } from '../assign/assign-engine';
import { portalEvents } from '../ops-portal/portal-events.service';
import { crmChatLink } from '../podocrm/crm-chat-link';
import { podoCrmWhatsAppSyncService } from '../podocrm/podocrm-whatsapp-sync.service';
import { autoReplyService } from './auto-reply.service';
import { codReplyService, isButton } from './cod-reply.service';
import { leadWhatsAppService } from './lead-whatsapp.service';
import { isBroadcastOptOut, isCrmOptOut } from './opt-out';
import { orderFlowRepository } from './order-flow.repository';
import { whatsappCallWebhook, type CallWebhookValue } from './whatsapp-call.webhook';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { markWhatsAppOld, type WhatsAppSavedKind } from './whatsapp-saved';
import { verifyMetaHubSignature } from './meta-webhook-signature';

const PODOCRM_FORWARD_TIMEOUT_MS = 8_000;

/** Changes of the account, which come without a phone number id: what of our saved answers they end. */
const SAVED_ENDED_BY: Record<string, WhatsAppSavedKind[]> = {
  message_template_status_update: ['templates'],
  phone_number_quality_update: ['number'],
  phone_number_name_update: ['number'],
  account_update: ['number', 'health'],
};

interface WebhookContact {
  profile?: { name?: string; username?: string };
  /** Phone number; left out when the person uses a username and Meta may not share the number. */
  wa_id?: string;
  /** Meta's id for this person with this business. */
  user_id?: string;
}

interface WebhookMessage {
  /** Phone number; can be left out, see WebhookContact.wa_id. */
  from?: string;
  from_user_id?: string;
  to?: string;
  to_user_id?: string;
  id: string;
  timestamp: string;
  type: string;
  /** The message this one answers: a swipe reply or a pressed button. */
  context?: { id?: string };
  text?: { body?: string };
  image?: { caption?: string };
  button?: { text?: string };
  interactive?: {
    type?: string;
    button_reply?: { title?: string };
    list_reply?: { title?: string };
    /** Their answer to "may we call you", or a yes that Meta gives because they called us. */
    call_permission_reply?: { response?: string; response_source?: string };
  };
  /** Present on the first message of a chat started from a click-to-WhatsApp ad. */
  referral?: {
    source_url?: string;
    source_id?: string;
    source_type?: string;
    headline?: string;
    body?: string;
    ctwa_clid?: string;
  };
}

interface WebhookStatus {
  id: string;
  status: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string; message?: string }[];
}

interface WebhookValue {
  messaging_product?: string;
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: WebhookContact[];
  messages?: WebhookMessage[];
  message_echoes?: WebhookMessage[];
  statuses?: WebhookStatus[];
}

interface WebhookPayload {
  object?: string;
  entry?: { id: string; changes?: { field: string; value: WebhookValue }[] }[];
}

/** What a chat is saved under: the phone number, or Meta's id for the person when there is none. */
function senderId(message: WebhookMessage): string | null {
  return message.from || message.from_user_id || null;
}

function recipientId(echo: WebhookMessage): string | null {
  return echo.to?.replace(/\D/g, '') || echo.to_user_id || null;
}

/** Contact names by phone number and by user id. */
function contactNames(contacts: WebhookContact[] | undefined): Map<string, string> {
  const names = new Map<string, string>();
  for (const { profile, wa_id, user_id } of contacts ?? []) {
    const name = profile?.name || (profile?.username ? `@${profile.username}` : null);
    if (!name) continue;
    for (const id of [wa_id, user_id]) if (id) names.set(id, name);
  }
  return names;
}

const callAnswer = (message: WebhookMessage) => message.interactive?.call_permission_reply;

function messageBody(message: WebhookMessage): string {
  const mayCall = callAnswer(message);
  if (mayCall) return mayCall.response === 'accept' ? 'Allowed calls' : 'Did not allow calls';
  if (message.type === 'text') {
    return message.text?.body?.trim() || '';
  }
  if (message.type === 'image') {
    return message.image?.caption?.trim() || '[Image]';
  }
  if (message.type === 'button') {
    return message.button?.text?.trim() || '[Button]';
  }
  if (message.type === 'interactive') {
    return (
      message.interactive?.button_reply?.title ||
      message.interactive?.list_reply?.title ||
      '[Interactive]'
    );
  }
  return `[${message.type}]`;
}

/** Owner of a WhatsApp phone number (Embedded Signup connection), when present. */
async function resolveConnection(phoneNumberId: string | undefined | null): Promise<{
  organizationId: string;
  customerId: string | null;
} | null> {
  if (!phoneNumberId) return null;
  const connection = await prisma.socialWhatsAppConnection.findUnique({
    where: { phoneNumberId },
    select: { organizationId: true, customerId: true },
  });
  return connection;
}

/**
 * Accept env WHATSAPP_PHONE_NUMBER_ID or any Embedded Signup connection.
 * Skip (with one warning) only when the webhook names a phone_number_id that matches neither.
 */
async function shouldAcceptPhoneNumberId(
  webhookPhoneNumberId: string | undefined | null,
  envPhoneNumberId: string | undefined
): Promise<boolean> {
  if (!webhookPhoneNumberId) return true;
  if (envPhoneNumberId && webhookPhoneNumberId === envPhoneNumberId) return true;
  if (await resolveConnection(webhookPhoneNumberId)) return true;
  console.warn(`[whatsapp] ignoring webhook for unknown phone_number_id=${webhookPhoneNumberId}`);
  return false;
}

/** Meta delivery statuses are lowercase; map anything unexpected that means failure. */
function normalizeDeliveryStatus(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'failed' || normalized === 'failure' || normalized === 'undeliverable') {
    return 'failed';
  }
  return normalized;
}

/**
 * Whose number a message came to: that of its connection. The number in the server's settings has
 * none. It belongs to whoever runs this server and to no client, also when the person has a chat with
 * one of the clients.
 */
async function resolveOwner(
  waId: string,
  phoneNumberId: string | undefined | null
): Promise<{ organizationId: string; customerId: string | null }> {
  const connection = await resolveConnection(phoneNumberId);
  if (connection) {
    return connection;
  }

  if (phoneNumberId) {
    const operator = await prisma.user.findFirst({
      where: { isPlatformAdmin: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
    });
    if (operator) return { organizationId: operator.organizationId, customerId: null };
  }
  const conversation =
    (await prisma.whatsAppConversation.findFirst({
      where: { waId, crmNumberId: '' },
      orderBy: { lastMessageAt: 'desc' },
      select: { organizationId: true, customerId: true },
    })) ??
    (await prisma.whatsAppConversation.findFirst({
      where: { crmNumberId: '' },
      orderBy: { lastMessageAt: 'desc' },
      select: { organizationId: true, customerId: true },
    }));
  if (conversation) {
    return {
      organizationId: conversation.organizationId,
      customerId: phoneNumberId ? null : conversation.customerId,
    };
  }

  const org = await prisma.organization.findFirst({
    where: { deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!org) {
    throw new HttpError(503, 'No organization configured for WhatsApp inbox');
  }
  return { organizationId: org.id, customerId: null };
}

/** By default in production only; elsewhere when asked for, or when an address is set. */
function forwardsToPodoCrm(): boolean {
  const env = getServerEnv();
  if (env.PODOCRM_WHATSAPP_FORWARD === 'false') return false;
  return (
    env.PODOCRM_WHATSAPP_FORWARD === 'true' ||
    env.NODE_ENV === 'production' ||
    Boolean(env.PODOCRM_WHATSAPP_WEBHOOK_URL)
  );
}

type WebhookChange = NonNullable<NonNullable<WebhookPayload['entry']>[number]['changes']>[number];

/**
 * The part of a webhook that is about one number: its own changes, and those of its account that name
 * no number. Null when there is none. The workspace holds other clients' numbers too, and those
 * chats are not PodoCRM's to see.
 */
export function webhookPartFor(
  payload: WebhookPayload,
  phoneNumberId: string,
  wabaIds: ReadonlySet<string>
): { payload: WebhookPayload; whole: boolean } | null {
  let whole = true;
  const belongs = (entryId: string, change: WebhookChange) => {
    const number = change.value?.metadata?.phone_number_id;
    const own = number ? number === phoneNumberId : wabaIds.has(entryId);
    if (!own) whole = false;
    return own;
  };
  const entry = (payload.entry ?? [])
    .map((item) => ({
      ...item,
      changes: (item.changes ?? []).filter((change) => belongs(item.id, change)),
    }))
    .filter((item) => item.changes.length > 0);
  return entry.length ? { payload: { ...payload, entry }, whole } : null;
}

/** Meta's signature for a body that we cut down ourselves. */
function metaSignature(body: string): string | null {
  const secret = getServerEnv().META_APP_SECRET;
  return secret ? `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` : null;
}

export const whatsappWebhookService = {
  verify(mode: string | null, token: string | null, challenge: string | null): string {
    const expected = getServerEnv().META_WEBHOOK_VERIFY_TOKEN;
    if (!expected) {
      throw new HttpError(503, 'META_WEBHOOK_VERIFY_TOKEN is not set');
    }
    if (mode !== 'subscribe' || !token || token !== expected || !challenge) {
      throw new HttpError(403, 'Webhook verification failed');
    }
    return challenge;
  },

  assertSignature(rawBody: string, signatureHeader: string | null): void {
    const env = getServerEnv();
    if (!env.META_APP_SECRET) {
      // Fine in local/dev only; in production anyone could post fake messages.
      if (env.NODE_ENV === 'production') {
        console.error('[meta-webhook] rejected: META_APP_SECRET is not set');
        throw new HttpError(503, 'META_APP_SECRET is not set');
      }
      return;
    }
    verifyMetaHubSignature(rawBody, signatureHeader, env.META_APP_SECRET);
  },

  /**
   * Route B: hands PodoCRM what Meta sent about the paired number: the exact body and signature, or
   * its own part of it signed again. Fire-and-forget safe — never throws to the caller.
   */
  async forwardToPodoCrm(rawBody: string, signatureHeader: string | null): Promise<void> {
    if (!forwardsToPodoCrm()) return;
    try {
      const payload = JSON.parse(rawBody) as WebhookPayload;
      if (payload.object !== 'whatsapp_business_account') return;
      for (const link of await prisma.socialPodoCrmWhatsAppSync.findMany({
        select: { phoneNumberId: true, podocrmBaseUrl: true },
      })) {
        const accounts = await prisma.socialWhatsAppConnection.findMany({
          where: { phoneNumberId: link.phoneNumberId },
          select: { wabaId: true },
        });
        const part = webhookPartFor(
          payload,
          link.phoneNumberId,
          new Set(accounts.map(({ wabaId }) => wabaId))
        );
        if (!part) continue;
        const body = part.whole ? rawBody : JSON.stringify(part.payload);
        const url =
          getServerEnv().PODOCRM_WHATSAPP_WEBHOOK_URL ??
          `${link.podocrmBaseUrl.replace(/\/$/, '')}/whatsapp/webhook`;
        await this.postToPodoCrm(url, body, part.whole ? signatureHeader : metaSignature(body));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error(`[whatsapp] forwarded webhook to PodoCRM error=${message}`);
    }
  },

  async postToPodoCrm(url: string, rawBody: string, signature: string | null): Promise<void> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (signature) {
        headers['X-Hub-Signature-256'] = signature;
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: rawBody,
        signal: AbortSignal.timeout(PODOCRM_FORWARD_TIMEOUT_MS),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.error(
          `[whatsapp] forwarded webhook to PodoCRM status=${response.status}${detail ? ` body=${detail.slice(0, 200)}` : ''}`
        );
        return;
      }

      console.info(`[whatsapp] forwarded webhook to PodoCRM status=${response.status}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error(`[whatsapp] forwarded webhook to PodoCRM error=${message}`);
    }
  },

  async ingest(payload: WebhookPayload): Promise<{ stored: number }> {
    if (payload.object !== 'whatsapp_business_account') {
      return { stored: 0 };
    }
    const envPhoneNumberId = getServerEnv().WHATSAPP_PHONE_NUMBER_ID;
    let stored = 0;
    let codAnswerLost = false;

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const ended = SAVED_ENDED_BY[change.field];
        if (ended) {
          if (entry.id) await markWhatsAppOld(entry.id, ended);
          continue;
        }
        if (change.field === 'calls') {
          // Never sent again because of a call: that would bring the messages with it twice.
          await whatsappCallWebhook.handle(change.value as CallWebhookValue).catch((error) => {
            console.error('[wa-call] could not handle a call event', error);
          });
          continue;
        }
        // With several apps on the WABA, apps that don't own the thread get inbound copies as 'standby'.
        // message_echoes = outbound copies when another app (e.g. PodoCRM) sent on the same number.
        if (
          change.field !== 'messages' &&
          change.field !== 'standby' &&
          change.field !== 'message_echoes'
        ) {
          continue;
        }
        const value = change.value;
        if (!(await shouldAcceptPhoneNumberId(value.metadata?.phone_number_id, envPhoneNumberId))) {
          continue;
        }

        for (const status of value.statuses ?? []) {
          if (status.id && status.status) {
            const deliveryStatus = normalizeDeliveryStatus(status.status);
            await whatsappChatRepository.updateMessageStatus(status.id, deliveryStatus);
            // Keep order-flow activity in sync (delivered / read / failed).
            void orderFlowRepository.updateMessageStatusByWamid(status.id, deliveryStatus);
            void podoCrmWhatsAppSyncService.relayStatus({
              phoneNumberId: value.metadata?.phone_number_id ?? null,
              wamid: status.id,
              status: deliveryStatus,
              recipientId: status.recipient_id ?? null,
              timestamp: status.timestamp ?? null,
            });
          }
        }

        const names = contactNames(value.contacts);

        const webhookPhoneNumberId = value.metadata?.phone_number_id ?? null;
        // PodoCRM shows this number's chats here, answers by itself and brings the same messages too.
        const crm = await crmChatLink(webhookPhoneNumberId);

        for (const message of value.messages ?? []) {
          const mayCall = callAnswer(message);
          // Nobody wrote or pressed anything: Meta says it because they called.
          if (mayCall?.response_source === 'automatic') continue;
          const body = messageBody(message);
          if (!body) {
            continue;
          }
          const waId = senderId(message);
          if (!waId) {
            console.warn(
              `[whatsapp] message ${message.id} has no phone number or user id; not stored`
            );
            continue;
          }
          const timestamp = new Date(Number(message.timestamp) * 1000);
          const { organizationId, customerId } =
            crm ?? (await resolveOwner(waId, webhookPhoneNumberId));

          const known = crm && (await whatsappChatRepository.findMessageByWamid(message.id));
          const conversation = known
            ? { id: known.conversationId, adSourceId: null }
            : await whatsappChatRepository.upsertConversation({
                organizationId,
                customerId,
                waId,
                contactName: names.get(waId) ?? null,
                preview: body,
                timestamp,
                inbound: true,
                crmNumberId: crm?.crmNumberId,
              });
          // Answers and notifications below run once: only for the delivery that stored it.
          const { message: saved, isNew } = await whatsappChatRepository.claimMessage({
            organizationId,
            conversationId: conversation.id,
            wamid: message.id,
            direction: 'inbound',
            type: message.type,
            body,
            status: 'received',
            source: 'customer',
            phoneNumberId: webhookPhoneNumberId,
            timestamp,
          });
          const optsOut = crm ? isCrmOptOut(body, isButton(message.type)) : isBroadcastOptOut(body);
          if (optsOut) {
            await whatsappChatRepository.setOptedOut(conversation.id, timestamp);
          }
          // Before the automatic answer, which would become the last message they got from us. Also for
          // a repeated delivery: the first one may have stopped halfway.
          if (!mayCall) {
            await codReplyService
              .record({
                organizationId,
                conversationId: conversation.id,
                waId,
                wamid: message.id,
                body,
                pressedButton: isButton(message.type),
                quotedWamid: message.context?.id ?? null,
                phoneNumberId: webhookPhoneNumberId,
                sentAt: timestamp,
              })
              .catch((error: unknown) => {
                console.error(
                  `[order-flows] could not record a COD answer, message ${message.id}`,
                  error
                );
                codAnswerLost = true;
              });
          }
          if (isNew) {
            if (crm) await whatsappChatRepository.addUnread(conversation.id);
            await autoReplyService.maybeReply({
              organizationId,
              customerId,
              waId,
              body,
              phoneNumberId: webhookPhoneNumberId,
              sentAt: timestamp,
              // Sending needs a phone number.
              skip: Boolean(crm) || optsOut || Boolean(mayCall) || isWhatsAppUserId(waId),
            });
            void portalEvents.whatsappReceived({
              organizationId,
              phoneNumberId: webhookPhoneNumberId,
              waId,
              message: { id: saved.id, text: body, type: message.type, createdAt: timestamp },
            });

            // A reply stops the lead's follow-ups; a chat from an ad becomes a lead.
            await leadWhatsAppService.onInbound(organizationId, waId, customerId);
            const referral = message.referral;
            if (referral && !conversation.adSourceId) {
              await prisma.whatsAppConversation.update({
                where: { id: conversation.id },
                data: {
                  adSourceId: (referral.source_id || referral.ctwa_clid || 'ad').slice(0, 64),
                  adHeadline: referral.headline?.slice(0, 255) ?? null,
                  adSourceUrl: referral.source_url?.slice(0, 1024) ?? null,
                },
              });
              // On such a number PodoCRM keeps the lead.
              if (!crm) {
                await leadWhatsAppService.onAdChat({
                  organizationId,
                  customerId,
                  waId,
                  contactName: names.get(waId) ?? null,
                  referral: { ...referral },
                });
              }
            }
            if (!optsOut && !mayCall) {
              void assignNew({ kind: 'whatsapp', id: conversation.id, customerId });
            }
          }
          stored += 1;
        }

        // Outbound echoes from other apps (CRM) on the same WhatsApp number.
        for (const echo of value.message_echoes ?? []) {
          const body = messageBody(echo);
          const recipientWaId = recipientId(echo);
          if (!body || !recipientWaId) {
            continue;
          }
          const timestamp = new Date(Number(echo.timestamp) * 1000);
          // PodoCRM tells us itself what was sent, with the name of who wrote it.
          if (crm && (await whatsappChatRepository.findMessageByWamid(echo.id))) continue;
          const { organizationId, customerId } =
            crm ?? (await resolveOwner(recipientWaId, webhookPhoneNumberId));
          const conversation = await whatsappChatRepository.upsertConversation({
            organizationId,
            customerId,
            waId: recipientWaId,
            contactName: names.get(recipientWaId) ?? null,
            preview: body,
            timestamp,
            inbound: false,
            crmNumberId: crm?.crmNumberId,
          });
          // If Social already stored this wamid, keep podosocial; otherwise label as CRM/external.
          await whatsappChatRepository.createMessage({
            organizationId,
            conversationId: conversation.id,
            wamid: echo.id,
            direction: 'outbound',
            type: echo.type,
            body,
            status: 'sent',
            source: 'podocrm',
            senderLabel: 'PodoCRM',
            phoneNumberId: webhookPhoneNumberId,
            timestamp,
          });
          stored += 1;
        }
      }
    }

    // Meta then delivers it again. Everything above is stored and answered only once.
    if (codAnswerLost) throw new HttpError(503, 'Could not record an answer, send it again');
    return { stored };
  },
};
