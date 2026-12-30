import 'server-only';
import { randomUUID } from 'node:crypto';
import { decrypt, encrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import {
  ALL_CLIENTS_LEADS,
  type PodoCrmWhatsAppHistorySyncResult,
  type PodoCrmWhatsAppLinkResult,
  type PodoCrmWhatsAppSyncStatus,
} from '../../types/podocrm-whatsapp-sync';
import { outboundSenderLabel } from '../whatsapp/outbound-message';
import { whatsappChatRepository } from '../whatsapp/whatsapp-chat.repository';
import { pickString, readSignedRequest, signedPost } from './podocrm-signed';
import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';

const DEFAULT_PODOCRM_API_BASE = 'https://rockitcrm.in/api';
const LINK_TIMEOUT_MS = 15_000;
const HISTORY_TIMEOUT_MS = 30_000;
const HISTORY_BATCH_LIMIT = 400;

interface LinkApiData {
  sync_secret?: string;
  syncSecret?: string;
  phone_number_id?: string;
  phoneNumberId?: string;
  podocrm_company_id?: string;
  podocrmCompanyId?: string;
  company_id?: string;
  companyId?: string;
  podocrm_base_url?: string;
  podocrmBaseUrl?: string;
}

interface PartnerEcho {
  phone_number_id?: string;
  wamid?: string;
  to?: string;
  type?: string;
  text?: string | null;
  template?: { name?: string; language?: string | null } | null;
  sent_at?: string;
  /** A name, or who wrote it and in which of the two apps. */
  sender?: string | { product?: string; user_name?: string | null } | null;
}

interface LinkApiResponse {
  success?: boolean;
  data?: LinkApiData;
  error?: string;
  code?: string;
  message?: string;
}

const DEFAULT_PARTNER_BASE_URL = 'https://social.podospheretechnologies.com/api';

function redactLinkLog(payload: unknown): string {
  try {
    const clone = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    const data = clone.data;
    if (data && typeof data === 'object' && data !== null) {
      const nested = data as Record<string, unknown>;
      for (const key of ['sync_secret', 'syncSecret', 'sync_token', 'syncToken', 'secret']) {
        if (typeof nested[key] === 'string') {
          const value = nested[key] as string;
          nested[key] = value.length > 8 ? `${value.slice(0, 4)}…${value.slice(-4)}` : '[redacted]';
        }
      }
    }
    for (const key of ['sync_secret', 'syncSecret', 'sync_token', 'syncToken', 'secret']) {
      if (typeof clone[key] === 'string') {
        const value = clone[key] as string;
        clone[key] = value.length > 8 ? `${value.slice(0, 4)}…${value.slice(-4)}` : '[redacted]';
      }
    }
    return JSON.stringify(clone);
  } catch {
    return '[unserializable link response]';
  }
}

function apiBase(): string {
  const env = getServerEnv();
  return (env.PODOCRM_API_BASE_URL ?? DEFAULT_PODOCRM_API_BASE).replace(/\/$/, '');
}

function partnerBaseUrl(): string {
  // Prefer production Social API URL so CRM always gets a stable partner callback base.
  const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');
  if (appUrl.includes('social.podospheretechnologies.com')) {
    return `${appUrl}/api`;
  }
  return DEFAULT_PARTNER_BASE_URL;
}

export function toStatus(
  row: Awaited<ReturnType<typeof podoCrmWhatsAppSyncRepository.findByOrganization>>
): PodoCrmWhatsAppSyncStatus {
  if (!row) {
    return {
      linked: false,
      phoneNumberId: null,
      podocrmCompanyId: null,
      podocrmBaseUrl: null,
      linkedAt: null,
      lastPingAt: null,
      leadScope: null,
      chatClientId: null,
      chatNumberPhone: null,
    };
  }
  return {
    linked: true,
    phoneNumberId: row.phoneNumberId,
    podocrmCompanyId: row.podocrmCompanyId,
    podocrmBaseUrl: row.podocrmBaseUrl,
    linkedAt: row.linkedAt.toISOString(),
    lastPingAt: row.lastPingAt?.toISOString() ?? null,
    leadScope: row.leadScope,
    chatClientId: row.chatCustomerId,
    chatNumberPhone: row.chatNumberPhone,
  };
}

export const podoCrmWhatsAppSyncService = {
  async getStatus(organizationId: string): Promise<PodoCrmWhatsAppSyncStatus> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    return toStatus(row);
  },

  async link(organizationId: string, code: string): Promise<PodoCrmWhatsAppLinkResult> {
    const trimmed = code.trim().toUpperCase();
    if (!/^PSL-[A-Z0-9]+-[A-Z0-9]+$/.test(trimmed)) {
      throw new HttpError(400, 'Invalid link code. Paste a code like PSL-9R76E-PPAD2 from PodoCRM.');
    }

    const workspaceId = organizationId.slice(0, 64);
    const requestBody = {
      code: trimmed,
      workspace_id: workspaceId,
      partner_base_url: partnerBaseUrl(),
    };

    let response: Response;
    try {
      response = await fetch(`${apiBase()}/sync/whatsapp/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not reach PodoCRM';
      throw new HttpError(502, `PodoCRM link failed: ${message}`);
    }

    const payload = (await response.json().catch(() => ({}))) as LinkApiResponse;
    console.info(`[podocrm-sync] link response status=${response.status} body=${redactLinkLog(payload)}`);

    if (!response.ok || payload.success === false) {
      const detail =
        payload.message ||
        payload.error ||
        payload.code ||
        (response.status === 404
          ? 'LINK_CODE_INVALID — generate a new code in PodoCRM'
          : `Link failed (HTTP ${response.status})`);
      throw new HttpError(
        response.status === 404 || payload.code === 'LINK_CODE_INVALID' ? 404 : 502,
        String(detail)
      );
    }

    // PodoCRM success shape: { success: true, data: { sync_secret, phone_number_id, ... } }
    const data = payload.data;
    if (!data || typeof data !== 'object') {
      throw new HttpError(502, 'PodoCRM link response was missing data object');
    }

    const syncSecret = pickString(data.sync_secret, data.syncSecret);
    const phoneNumberId = pickString(data.phone_number_id, data.phoneNumberId);
    const companyId = pickString(
      data.podocrm_company_id,
      data.podocrmCompanyId,
      data.company_id,
      data.companyId
    );
    // The address that just answered. PodoCRM may still name an older one that is gone by now, and
    // everything after the pairing would go there.
    const baseUrl = apiBase();
    const namedUrl = pickString(data.podocrm_base_url, data.podocrmBaseUrl)?.replace(/\/$/, '');
    if (namedUrl && namedUrl !== baseUrl) {
      console.warn(`[podocrm-sync] PodoCRM names ${namedUrl} as its address; keeping ${baseUrl}`);
    }

    if (!syncSecret || !phoneNumberId || !companyId) {
      throw new HttpError(
        502,
        `PodoCRM link data missing required fields (got keys: ${Object.keys(data).join(', ') || 'none'})`
      );
    }

    await podoCrmWhatsAppSyncRepository.forgetOtherCompany(organizationId, companyId);
    await podoCrmWhatsAppSyncRepository.takeNumber(organizationId, phoneNumberId);
    await podoCrmWhatsAppSyncRepository.upsert({
      organizationId,
      syncSecret: encrypt(syncSecret),
      phoneNumberId,
      podocrmCompanyId: companyId,
      podocrmBaseUrl: baseUrl,
    });

    // Activate sync with a signed ping (do not fail the link if ping is temporarily down).
    try {
      const ping = await signedPost(baseUrl, '/sync/whatsapp/ping', syncSecret, {
        event_id: randomUUID(),
        phone_number_id: phoneNumberId,
        workspace_id: workspaceId,
      });
      if (ping.ok) {
        await podoCrmWhatsAppSyncRepository.markPinged(organizationId);
        console.info(`[podocrm-sync] ping ok status=${ping.status}`);
      } else {
        console.error(`[podocrm-sync] ping failed status=${ping.status}`);
      }
    } catch (error) {
      console.error(
        `[podocrm-sync] ping error=${error instanceof Error ? error.message : 'unknown'}`
      );
    }

    const status = await this.getStatus(organizationId);
    return {
      ...status,
      // One-time hint only — do not log this value.
      syncSecretPreview: `${syncSecret.slice(0, 4)}…${syncSecret.slice(-4)}`,
    };
  },

  /** Chooses whose leads go to PodoCRM: one client, or everyone. */
  async setLeadScope(organizationId: string, leadScope: string): Promise<PodoCrmWhatsAppSyncStatus> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!row) throw new HttpError(400, 'Link PodoCRM first.');
    if (leadScope !== ALL_CLIENTS_LEADS) {
      const client = await prisma.socialCustomer.findFirst({
        where: { id: leadScope, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!client) throw new HttpError(404, 'Client not found');
    }
    // The same choice again must not move the start date: a lead waiting for a retry would be lost.
    if (row.leadScope === leadScope) return toStatus(row);
    return toStatus(await podoCrmWhatsAppSyncRepository.setLeadScope(organizationId, leadScope));
  },

  /** Daily keep-alive: signed ping for every linked organization; updates `lastPingAt` on success. */
  async pingAll(): Promise<void> {
    const rows = await podoCrmWhatsAppSyncRepository.listAll();
    for (const row of rows) {
      try {
        const ping = await signedPost(row.podocrmBaseUrl, '/sync/whatsapp/ping', decrypt(row.syncSecret), {
          event_id: randomUUID(),
          phone_number_id: row.phoneNumberId,
          workspace_id: row.organizationId.slice(0, 64),
        });
        if (ping.ok) await podoCrmWhatsAppSyncRepository.markPinged(row.organizationId);
        else console.error(`[podocrm-sync] daily ping failed status=${ping.status}`);
      } catch (error) {
        console.error(`[podocrm-sync] daily ping error=${error instanceof Error ? error.message : 'unknown'}`);
      }
    }
  },

  async unlink(organizationId: string): Promise<void> {
    await podoCrmWhatsAppSyncRepository.delete(organizationId);
  },

  /**
   * Partner callback: PodoCRM posts outbound sends here so they appear in Social inbox.
   * Path matches partner_base_url + /sync/whatsapp/echo.
   */
  async ingestPartnerEcho(
    rawBody: string,
    signatureHeader: string | null
  ): Promise<{ stored: boolean }> {
    const { body, link } = await readSignedRequest<PartnerEcho>(rawBody, signatureHeader);
    const wamid = pickString(body.wamid);
    const to = pickString(body.to)?.replace(/\D/g, '');
    if (!wamid || !to) throw new HttpError(400, 'wamid and to are required');

    const { organizationId, phoneNumberId, chatCustomerId } = link;
    // Our own reply that went out through PodoCRM, or a repeated request.
    if (chatCustomerId && (await whatsappChatRepository.findMessageByWamid(wamid))) {
      return { stored: true };
    }
    const type = pickString(body.type) ?? 'text';
    const text =
      type === 'template'
        ? `Template: ${body.template?.name ?? 'unknown'}`
        : (pickString(body.text) ?? (type === 'text' ? '' : `[${type}]`));
    if (!text) throw new HttpError(400, 'Message text is empty');

    let customerId = chatCustomerId;
    if (!chatCustomerId) {
      // Nobody chose an inbox. Only a number that is connected here itself has a client, and what was
      // sent from it never goes into the chat of another one.
      const connection = await prisma.socialWhatsAppConnection.findUnique({
        where: { phoneNumberId },
        select: { organizationId: true, customerId: true },
      });
      if (connection?.organizationId !== organizationId) return { stored: false };
      const chat = await whatsappChatRepository.findConversation(organizationId, to);
      if (chat?.customerId && chat.customerId !== connection.customerId) return { stored: false };
      customerId = connection.customerId;
    }

    const sentAt = new Date(body.sent_at ?? Date.now());
    const timestamp = Number.isNaN(sentAt.getTime()) ? new Date() : sentAt;
    const { sender } = body;
    const name = typeof sender === 'string' ? sender : sender?.user_name;
    const fromHere = typeof sender === 'object' && sender?.product === 'podo_social';
    const conversation = await whatsappChatRepository.upsertConversation({
      organizationId,
      customerId,
      waId: to,
      preview: text,
      timestamp,
      inbound: false,
      crmNumberId: chatCustomerId ? phoneNumberId : undefined,
    });
    await whatsappChatRepository.createMessage({
      organizationId,
      conversationId: conversation.id,
      wamid,
      direction: 'outbound',
      type,
      body: text,
      status: 'sent',
      source: fromHere ? 'podosocial' : 'podocrm',
      senderLabel: fromHere ? outboundSenderLabel(name) : pickString(name) || 'PodoCRM',
      phoneNumberId,
      timestamp,
    });
    return { stored: true };
  },

  /**
   * Push existing Social WhatsApp messages of the paired number into PodoCRM so old chats appear
   * there. Never those of another number, nor old ones saved without their number.
   * Prefers batch `/sync/whatsapp/history`; falls back to per-message echo for outbound.
   */
  async syncHistory(organizationId: string): Promise<PodoCrmWhatsAppHistorySyncResult> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!row) {
      throw new HttpError(400, 'Link PodoCRM first, then sync chat history.');
    }

    const messages = await whatsappChatRepository.listRecentWithConversation(
      organizationId,
      row.phoneNumberId,
      HISTORY_BATCH_LIMIT
    );
    if (messages.length === 0) {
      return { attempted: 0, synced: 0, mode: 'batch', skipped: 0 };
    }

    const secret = decrypt(row.syncSecret);
    const workspaceId = organizationId.slice(0, 64);
    const payloadMessages = messages.map((message) => {
      const waId = message.conversation.waId;
      const isInbound = message.direction === 'inbound';
      const isTemplate = message.type === 'template' || message.body.startsWith('Template:');
      const entry: Record<string, unknown> = {
        wamid: message.wamid ?? `social-${message.id}`,
        direction: isInbound ? 'inbound' : 'outbound',
        type: isTemplate ? 'template' : 'text',
        text: message.body,
        sent_at: message.timestamp.toISOString(),
        contact_name: message.conversation.contactName ?? null,
        status: message.status ?? null,
      };
      if (isInbound) {
        entry.from = waId;
        entry.to = row.phoneNumberId;
        entry.sender = null;
      } else {
        entry.to = waId;
        entry.from = row.phoneNumberId;
        entry.sender = 'PodoSocial';
        if (isTemplate) {
          const match = /^Template:\s*([^\s(]+)/i.exec(message.body);
          entry.template = {
            name: match?.[1] ?? 'unknown',
            language: null,
          };
        }
      }
      return entry;
    });

    try {
      const response = await signedPost(
        row.podocrmBaseUrl,
        '/sync/whatsapp/history',
        secret,
        {
          event_id: randomUUID(),
          phone_number_id: row.phoneNumberId,
          workspace_id: workspaceId,
          messages: payloadMessages,
        },
        HISTORY_TIMEOUT_MS
      );
      if (response.ok) {
        console.info(
          `[podocrm-sync] history batch ok status=${response.status} count=${payloadMessages.length}`
        );
        return {
          attempted: payloadMessages.length,
          synced: payloadMessages.length,
          mode: 'batch',
          skipped: 0,
        };
      }
      console.error(
        `[podocrm-sync] history batch failed status=${response.status}; falling back to echo`
      );
    } catch (error) {
      console.error(
        `[podocrm-sync] history batch error=${error instanceof Error ? error.message : 'unknown'}; falling back to echo`
      );
    }

    // Fallback: replay outbound via echo (inbound already arrives via webhook forward going forward).
    let synced = 0;
    let skipped = 0;
    for (const message of messages) {
      if (message.direction !== 'outbound' || !message.wamid) {
        skipped += 1;
        continue;
      }
      const isTemplate = message.type === 'template' || message.body.startsWith('Template:');
      try {
        const body: Record<string, unknown> = {
          event_id: randomUUID(),
          phone_number_id: row.phoneNumberId,
          wamid: message.wamid,
          to: message.conversation.waId,
          type: isTemplate ? 'template' : 'text',
          sent_at: message.timestamp.toISOString(),
          sender: 'PodoSocial',
        };
        if (isTemplate) {
          const match = /^Template:\s*([^\s(]+)/i.exec(message.body);
          body.template = { name: match?.[1] ?? 'unknown', language: null };
        } else {
          body.text = message.body;
        }
        const response = await signedPost(row.podocrmBaseUrl, '/sync/whatsapp/echo', secret, body);
        if (response.ok) {
          synced += 1;
        } else {
          skipped += 1;
          console.error(`[podocrm-sync] history echo failed status=${response.status}`);
        }
      } catch (error) {
        skipped += 1;
        console.error(
          `[podocrm-sync] history echo error=${error instanceof Error ? error.message : 'unknown'}`
        );
      }
    }

    return {
      attempted: messages.length,
      synced,
      mode: 'echo-fallback',
      skipped,
    };
  },

  /**
   * Fire-and-forget echo of outbound Social replies into PodoCRM. Only for messages sent from the
   * paired number: the workspace can hold other clients' numbers, whose chats PodoCRM must not get.
   */
  async echoOutbound(
    organizationId: string,
    input: {
      /** The number the message was sent from. */
      phoneNumberId: string;
      wamid: string;
      to: string;
      type: 'text' | 'template';
      text?: string;
      templateName?: string;
      language?: string;
      sender?: string | null;
    }
  ): Promise<void> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    if (!row || row.phoneNumberId !== input.phoneNumberId) return;

    try {
      const secret = decrypt(row.syncSecret);
      const body: Record<string, unknown> = {
        event_id: randomUUID(),
        phone_number_id: row.phoneNumberId,
        wamid: input.wamid,
        to: input.to,
        type: input.type,
        sent_at: new Date().toISOString(),
        sender: { product: 'podo_social', user_name: input.sender ?? null },
      };
      if (input.type === 'text') {
        body.text = input.text ?? '';
      } else {
        body.template = {
          name: input.templateName,
          language: input.language,
        };
      }

      const response = await signedPost(row.podocrmBaseUrl, '/sync/whatsapp/echo', secret, body);
      if (!response.ok) {
        console.error(`[podocrm-sync] echo failed status=${response.status}`);
      }
    } catch (error) {
      console.error(
        `[podocrm-sync] echo error=${error instanceof Error ? error.message : 'unknown'}`
      );
    }
  },

  /** Fire-and-forget delivery status relay to the PodoCRM link of this very number, if any. */
  async relayStatus(input: {
    phoneNumberId?: string | null;
    wamid: string;
    status: string;
    recipientId?: string | null;
    timestamp?: string | null;
  }): Promise<void> {
    if (!input.phoneNumberId) return;
    const links = await podoCrmWhatsAppSyncRepository.findByPhoneNumberId(input.phoneNumberId);

    for (const row of links) {
      try {
        const secret = decrypt(row.syncSecret);
        const response = await signedPost(row.podocrmBaseUrl, '/sync/whatsapp/status', secret, {
          event_id: randomUUID(),
          phone_number_id: row.phoneNumberId,
          wamid: input.wamid,
          status: input.status,
          recipient_id: input.recipientId ?? null,
          timestamp: input.timestamp ?? null,
          at: input.timestamp ? new Date(Number(input.timestamp) * 1000).toISOString() : null,
        });
        if (!response.ok) {
          console.error(`[podocrm-sync] status failed status=${response.status}`);
        }
      } catch (error) {
        console.error(
          `[podocrm-sync] status error=${error instanceof Error ? error.message : 'unknown'}`
        );
      }
    }
  },
};
