import 'server-only';
import type { SocialWhatsAppAutoReply } from '@/generated/prisma/client';
import { singleAssignedCustomerId, organizationScope, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertSeesAll } from '@/shared/server/own-scope';
import {
  WHATSAPP_AUTO_REPLY_MATCH_TYPES,
  WHATSAPP_AUTO_REPLY_REPLY_TYPES,
  WHATSAPP_AUTO_REPLY_SENDER_LABEL,
  type WhatsAppAutoReplyMatchType,
  type WhatsAppAutoReplyReplyType,
} from '../../config/whatsapp-auto-reply';
import type { SendWhatsAppInput } from '../../types/whatsapp';
import type { WhatsAppAutoReplyItem, WhatsAppAutoReplySwitch } from '../../types/whatsapp-auto-reply';
import { AUTO_REPLY_WINDOW_MS, autoReplyAllowed } from './auto-reply.limit';
import { findMatchingAutoReply } from './auto-reply.match';
import { autoReplyRepository, type AutoReplyRow } from './auto-reply.repository';
import type { SaveWhatsAppAutoReplyBody } from './auto-reply.schema';
import { outboundPreview, outboundSenderLabel } from './outbound-message';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { whatsappService } from './whatsapp.service';

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function asDayArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6);
}

function asMatchType(value: string): WhatsAppAutoReplyMatchType {
  return (WHATSAPP_AUTO_REPLY_MATCH_TYPES as readonly string[]).includes(value)
    ? (value as WhatsAppAutoReplyMatchType)
    : 'keyword';
}

function asReplyType(value: string): WhatsAppAutoReplyReplyType {
  return (WHATSAPP_AUTO_REPLY_REPLY_TYPES as readonly string[]).includes(value)
    ? (value as WhatsAppAutoReplyReplyType)
    : 'text';
}

function toItem(row: AutoReplyRow): WhatsAppAutoReplyItem {
  return {
    id: row.id,
    clientId: row.customerId,
    clientName: row.customer?.name ?? null,
    name: row.name,
    matchType: asMatchType(row.matchType),
    pattern: row.pattern,
    caseSensitive: row.caseSensitive,
    replyType: asReplyType(row.replyType),
    replyText: row.replyText,
    templateName: row.templateName,
    templateLanguage: row.templateLanguage,
    templateVariables: asStringArray(row.templateVariables),
    businessHoursEnabled: row.businessHoursEnabled,
    businessHoursStart: row.businessHoursStart,
    businessHoursEnd: row.businessHoursEnd,
    businessHoursTimezone: row.businessHoursTimezone,
    businessHoursDays: asDayArray(row.businessHoursDays),
    priority: row.priority,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Free text reaches a person only within this time after their message. */
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Rules and the switch belong to one client, so "All clients" has to be narrowed first. */
async function requireOneClient(scope: ClientScope) {
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Pick one client first. Every rule belongs to one client');
  const client = await autoReplyRepository.findClient(scope.organizationId, customerId);
  if (!client) throw new HttpError(404, 'Client not found');
  return client;
}

/** What a matched rule sends, or null when the rule is incomplete. */
function replyMessage(rule: SocialWhatsAppAutoReply, to: string): SendWhatsAppInput | null {
  if (rule.replyType === 'template') {
    if (!rule.templateName || !rule.templateLanguage) return null;
    return {
      type: 'template',
      to,
      templateName: rule.templateName,
      language: rule.templateLanguage,
      variables: asStringArray(rule.templateVariables),
    };
  }
  const text = rule.replyText?.trim();
  return text ? { type: 'text', to, text } : null;
}

async function findOrThrow(scope: ClientScope, id: string) {
  const row = await autoReplyRepository.findById(scope, id);
  if (!row) throw new HttpError(404, 'Auto-reply not found');
  return row;
}

export const autoReplyService = {
  async list(scope: ClientScope): Promise<WhatsAppAutoReplyItem[]> {
    return (await autoReplyRepository.list(scope)).map(toItem);
  },

  async create(scope: ClientScope, body: SaveWhatsAppAutoReplyBody): Promise<WhatsAppAutoReplyItem> {
    assertSeesAll(scope, 'this setting');
    const client = await requireOneClient(scope);
    return toItem(await autoReplyRepository.create(scope.organizationId, client.id, body));
  },

  /** Gives a rule that has no client to one. It then answers on that client's numbers only. */
  async assign(scope: ClientScope, id: string, customerId: string): Promise<WhatsAppAutoReplyItem> {
    const rule = await findOrThrow(scope, id);
    if (rule.customerId) throw new HttpError(400, 'This rule already belongs to a client');
    const client = await autoReplyRepository.findClient(scope.organizationId, customerId);
    if (!client) throw new HttpError(404, 'Client not found');
    return toItem(await autoReplyRepository.assignClient(id, client.id));
  },

  async getSwitch(scope: ClientScope): Promise<WhatsAppAutoReplySwitch> {
    const { id, name, whatsappAutoReplyEnabled } = await requireOneClient(scope);
    return { clientId: id, clientName: name, enabled: whatsappAutoReplyEnabled };
  },

  async setSwitch(
    scope: ClientScope,
    enabled: boolean
  ): Promise<WhatsAppAutoReplySwitch & { changed: boolean }> {
    const { id, name } = await requireOneClient(scope);
    const changed = await autoReplyRepository.setClientSwitch(scope.organizationId, id, enabled);
    return { clientId: id, clientName: name, enabled, changed };
  },

  async update(
    scope: ClientScope,
    id: string,
    body: SaveWhatsAppAutoReplyBody
  ): Promise<WhatsAppAutoReplyItem> {
    assertSeesAll(scope, 'this setting');
    await findOrThrow(scope, id);
    return toItem(await autoReplyRepository.update(id, body));
  },

  async remove(scope: ClientScope, id: string): Promise<void> {
    assertSeesAll(scope, 'this setting');
    await findOrThrow(scope, id);
    await autoReplyRepository.softDelete(id);
  },

  /**
   * Match + send (F15). Call it only after the inbound message was stored as new, so a
   * redelivered webhook can never answer twice.
   * Never throws to the webhook — failures are logged only.
   */
  async maybeReply(input: {
    organizationId: string;
    customerId: string | null;
    waId: string;
    body: string;
    /** Business number that received the message; the reply goes out from the same one. */
    phoneNumberId?: string | null;
    /** When the person sent it. */
    sentAt?: Date;
    /** Skip when STOP/opt-out. */
    skip?: boolean;
  }): Promise<{ matched: boolean; ruleId?: string }> {
    if (input.skip || !input.body.trim()) {
      return { matched: false };
    }
    // Meta can deliver a message days late; by then an answer is refused or only confuses.
    if (input.sentAt && Date.now() - input.sentAt.getTime() > REPLY_WINDOW_MS) {
      return { matched: false };
    }

    try {
      if (input.customerId) {
        const client = await autoReplyRepository.findClient(input.organizationId, input.customerId);
        if (!client?.whatsappAutoReplyEnabled) return { matched: false };
      }
      const scope = organizationScope(input.organizationId, input.customerId);
      if (!(await whatsappService.isConfiguredForScope(scope, input.phoneNumberId))) {
        return { matched: false };
      }

      const existing = await whatsappChatRepository.findConversation(
        input.organizationId,
        input.waId,
        input.customerId
      );
      if (await whatsappChatRepository.hasOptedOut(input.organizationId, input.waId)) {
        return { matched: false };
      }

      const rules = await autoReplyRepository.listActiveForInbound(
        input.organizationId,
        input.customerId
      );
      const matched = findMatchingAutoReply(rules, input.body);
      if (!matched) {
        return { matched: false };
      }

      const message = replyMessage(matched, input.waId);
      if (!message) {
        return { matched: false };
      }
      if (existing) {
        const recent = await whatsappChatRepository.listSentBy(
          input.organizationId,
          existing.id,
          outboundSenderLabel(WHATSAPP_AUTO_REPLY_SENDER_LABEL),
          new Date(Date.now() - AUTO_REPLY_WINDOW_MS)
        );
        if (!autoReplyAllowed(recent, outboundPreview(message))) {
          console.warn(`[whatsapp] auto-reply limit reached waId=${input.waId}`);
          return { matched: false };
        }
      }

      await whatsappService.send(scope, message, {
        senderName: WHATSAPP_AUTO_REPLY_SENDER_LABEL,
        fromPhoneNumberId: input.phoneNumberId,
      });

      return { matched: true, ruleId: matched.id };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error(`[whatsapp] auto-reply failed waId=${input.waId}: ${message}`);
      return { matched: false };
    }
  },
};
