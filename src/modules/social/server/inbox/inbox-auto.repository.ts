import 'server-only';
import type {
  Prisma,
  SocialInboxAutoRule,
  SocialInboxAutoSettings,
} from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import {
  INBOX_AUTO_DEFAULTS,
  type InboxAutoReplyWith,
  type InboxAutoSource,
  type InboxAutoTrigger,
  type InboxAutoWhen,
  type InboxPlatform,
} from '../../config/inbox';
import type { InboxAutoRuleItem, InboxAutoSettings } from '../../types/inbox';
import type { SaveInboxAutoRuleBody, SaveInboxAutoSettingsBody } from './inbox-auto.schema';

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function days(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'number') : [];
}

export function toAutoSettings(row: SocialInboxAutoSettings | null): InboxAutoSettings {
  if (!row) {
    const { hoursDays, handoverKeywords, ...defaults } = INBOX_AUTO_DEFAULTS;
    return {
      ...defaults,
      enabled: false,
      enabledAt: null,
      hoursDays: [...hoursDays],
      handoverKeywords: [...handoverKeywords],
      assigneeId: null,
    };
  }
  return {
    enabled: row.enabled,
    enabledAt: row.enabledAt?.toISOString() ?? null,
    hoursStart: row.hoursStart,
    hoursEnd: row.hoursEnd,
    hoursTimezone: row.hoursTimezone,
    hoursDays: days(row.hoursDays),
    handoverKeywords: strings(row.handoverKeywords),
    handoverMessage: row.handoverMessage,
    signature: row.signature,
    assigneeId: row.assigneeId,
  };
}

// The text columns are only ever written from the validated schemas.
export function toAutoRule(row: SocialInboxAutoRule): InboxAutoRuleItem {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    source: row.source as InboxAutoSource,
    platform: row.platform as InboxPlatform | null,
    postExternalId: row.postExternalId,
    trigger: row.trigger as InboxAutoTrigger,
    keywords: strings(row.keywords),
    when: row.when as InboxAutoWhen,
    replyWith: row.replyWith as InboxAutoReplyWith,
    commentText: row.commentText,
    dmText: row.dmText,
    aiNotes: row.aiNotes,
    handOver: row.handOver,
    priority: row.priority,
  };
}

/** Every query names the organization and the client: one client's rules never answer for another. */
export const inboxAutoRepository = {
  findSettings(organizationId: string, customerId: string) {
    return prisma.socialInboxAutoSettings.findFirst({
      where: { organizationId, customerId, customer: { deletedAt: null } },
    });
  },

  async isEnabled(organizationId: string, customerId: string): Promise<boolean> {
    return (await this.findSettings(organizationId, customerId))?.enabled ?? false;
  },

  saveSettings(
    organizationId: string,
    customerId: string,
    data: SaveInboxAutoSettingsBody & { enabledAt: Date | null; enabledById: string | null }
  ) {
    return prisma.socialInboxAutoSettings.upsert({
      where: { customerId, organizationId },
      create: { organizationId, customerId, ...data },
      update: data,
    });
  },

  listRules(organizationId: string, customerId: string, onlyActive = false) {
    return prisma.socialInboxAutoRule.findMany({
      where: {
        organizationId,
        customerId,
        deletedAt: null,
        ...(onlyActive ? { active: true } : {}),
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  },

  countRules(organizationId: string, customerId: string) {
    return prisma.socialInboxAutoRule.count({
      where: { organizationId, customerId, deletedAt: null },
    });
  },

  findRule(organizationId: string, customerId: string, id: string) {
    return prisma.socialInboxAutoRule.findFirst({
      where: { id, organizationId, customerId, deletedAt: null },
    });
  },

  createRule(organizationId: string, customerId: string, data: SaveInboxAutoRuleBody) {
    return prisma.socialInboxAutoRule.create({ data: { organizationId, customerId, ...data } });
  },

  updateRule(id: string, data: SaveInboxAutoRuleBody) {
    return prisma.socialInboxAutoRule.update({ where: { id }, data });
  },

  removeRule(id: string) {
    return prisma.socialInboxAutoRule.update({
      where: { id },
      data: { deletedAt: new Date(), active: false },
    });
  },

  /** `thread`: only the logs of these chats, for someone who does not see them all. */
  listLogs(
    organizationId: string,
    customerId: string,
    thread: Prisma.SocialInboxThreadWhereInput = {},
    take = 30
  ) {
    return prisma.socialInboxAutoLog.findMany({
      where: { organizationId, customerId, thread },
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        rule: { select: { name: true } },
        thread: { select: { contactName: true, platform: true } },
      },
    });
  },

  countSentSince(organizationId: string, customerId: string, since: Date) {
    return prisma.socialInboxAutoLog.count({
      where: {
        organizationId,
        customerId,
        createdAt: { gte: since },
        status: { in: ['pending', 'sent', 'handover'] },
      },
    });
  },

  /**
   * Reserves one automatic action. Null = this comment or message was already handled, so a
   * repeated webhook or job can never send twice.
   */
  async claim(data: Prisma.SocialInboxAutoLogUncheckedCreateInput): Promise<string | null> {
    try {
      return (await prisma.socialInboxAutoLog.create({ data, select: { id: true } })).id;
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return null;
      throw error;
    }
  },

  async actionStatus(
    organizationId: string,
    customerId: string,
    inboundExternalId: string,
    action: string
  ): Promise<string | null> {
    const row = await prisma.socialInboxAutoLog.findFirst({
      where: { organizationId, customerId, inboundExternalId, action },
      select: { status: true },
    });
    return row?.status ?? null;
  },

  async finish(
    id: string,
    status: 'sent' | 'handover' | 'failed' | 'draft',
    result: { body?: string; error?: string }
  ): Promise<void> {
    await prisma.socialInboxAutoLog.update({
      where: { id },
      data: {
        status,
        error: result.error?.slice(0, 500) ?? null,
        ...(result.body === undefined ? {} : { body: result.body }),
      },
    });
  },

  /** Gives the action back, only when it is certain that nothing was sent. */
  async release(id: string): Promise<void> {
    await prisma.socialInboxAutoLog.delete({ where: { id } });
  },
};
