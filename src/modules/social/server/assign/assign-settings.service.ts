import 'server-only';
import type { SocialChatAssignRule, SocialChatAssignSettings } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { ASSIGN_RULES_MAX, type AssignChannel } from '../../config/chat-assign';
import { ALL_CLIENTS_LEADS } from '../../types/podocrm-whatsapp-sync';
import type {
  ChatAssignMember,
  ChatAssignOverview,
  ChatAssignRuleItem,
  ChatAssignSettings,
} from '../../types/chat-assign';
import type { AutoOwner } from '../inbox/inbox-auto-admin.service';
import { podoCrmWhatsAppSyncRepository } from '../podocrm/podocrm-whatsapp-sync.repository';
import { eligibleMembers } from './assign-members';
import { countUnassigned } from './assign-share-out';
import type { SaveChatAssignRuleBody, SaveChatAssignSettingsBody } from './assign.schema';

const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);

function toSettings(row: SocialChatAssignSettings | null): ChatAssignSettings {
  return {
    autoAssign: row?.autoAssign ?? false,
    ownOnly: row?.ownOnly ?? false,
    membersSeeUnassigned: row?.membersSeeUnassigned ?? false,
    assignCrmChats: row?.assignCrmChats ?? false,
    fallbackMemberIds: list(row?.fallbackMemberIds),
  };
}

function toRule(row: SocialChatAssignRule): ChatAssignRuleItem {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    channels: list(row.channels) as AssignChannel[],
    countries: list(row.countries),
    productWords: list(row.productWords),
    memberIds: list(row.memberIds),
  };
}

const IN_ORDER = [{ position: 'asc' as const }, { createdAt: 'asc' as const }];

/** Everyone who may get this client's chats or its leads. */
async function teamOf({ organizationId, customerId }: AutoOwner): Promise<ChatAssignMember[]> {
  const users = await prisma.user.findMany({
    where: { organizationId, deletedAt: null },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const all = users.map(({ id }) => id);
  const [chats, leads] = await Promise.all([
    eligibleMembers(prisma, organizationId, customerId, 'inbox', all),
    eligibleMembers(prisma, organizationId, customerId, 'leads', all),
  ]);
  return users
    .map(({ id, name }) => ({ id, name, chats: chats.has(id), leads: leads.has(id) }))
    .filter((member) => member.chats || member.leads);
}

/** People already in the list may have lost access since; only new ones are checked. */
async function assertTeam(owner: AutoOwner, wanted: string[], before: string[]): Promise<void> {
  const added = wanted.filter((id) => !before.includes(id));
  if (added.length === 0) return;
  const team = await teamOf(owner);
  if (added.every((id) => team.some((member) => member.id === id))) return;
  throw new HttpError(
    400,
    'One of these people may not open this client’s chats or leads. Give them the “Inbox” or “Leads” right first.'
  );
}

async function requireRule({ organizationId, customerId }: AutoOwner, id: string) {
  const rule = await prisma.socialChatAssignRule.findFirst({
    where: { id, organizationId, customerId },
  });
  if (!rule) throw new HttpError(404, 'Rule not found');
  return rule;
}

export const chatAssignSettingsService = {
  async overview(owner: AutoOwner & { name: string }): Promise<ChatAssignOverview> {
    const { organizationId, customerId, name } = owner;
    const [row, rules, members, crm] = await Promise.all([
      prisma.socialChatAssignSettings.findUnique({ where: { customerId } }),
      prisma.socialChatAssignRule.findMany({
        where: { organizationId, customerId },
        orderBy: IN_ORDER,
      }),
      teamOf(owner),
      podoCrmWhatsAppSyncRepository.findByOrganization(organizationId),
    ]);
    const settings = toSettings(row);
    return {
      clientId: customerId,
      clientName: name,
      settings,
      rules: rules.map(toRule),
      members,
      crmBringsChats: crm?.chatCustomerId === customerId,
      crmGetsLeads: crm?.leadScope === ALL_CLIENTS_LEADS || crm?.leadScope === customerId,
      unassigned: await countUnassigned(owner, settings.assignCrmChats),
    };
  },

  /** Changes only the settings: chats and leads that are there keep who they have. */
  async saveSettings(
    owner: AutoOwner,
    body: SaveChatAssignSettingsBody,
    userId: string
  ): Promise<ChatAssignSettings> {
    const { organizationId, customerId } = owner;
    const before = toSettings(
      await prisma.socialChatAssignSettings.findUnique({ where: { customerId } })
    );
    await assertTeam(owner, body.fallbackMemberIds, before.fallbackMemberIds);
    const switchedOn =
      (body.autoAssign && !before.autoAssign) || (body.ownOnly && !before.ownOnly);
    const data = {
      ...body,
      ...(switchedOn ? { enabledAt: new Date(), enabledById: userId } : {}),
    };
    return toSettings(
      await prisma.socialChatAssignSettings.upsert({
        where: { customerId },
        create: { ...data, organizationId, customerId },
        update: data,
      })
    );
  },

  async createRule(owner: AutoOwner, body: SaveChatAssignRuleBody): Promise<ChatAssignRuleItem> {
    const { organizationId, customerId } = owner;
    const { _count, _max } = await prisma.socialChatAssignRule.aggregate({
      where: { organizationId, customerId },
      _count: true,
      _max: { position: true },
    });
    if (_count >= ASSIGN_RULES_MAX) {
      throw new HttpError(400, `Up to ${ASSIGN_RULES_MAX} rules per client`);
    }
    await assertTeam(owner, body.memberIds, []);
    return toRule(
      await prisma.socialChatAssignRule.create({
        data: { ...body, organizationId, customerId, position: (_max.position ?? 0) + 1 },
      })
    );
  },

  async updateRule(
    owner: AutoOwner,
    id: string,
    body: SaveChatAssignRuleBody
  ): Promise<ChatAssignRuleItem> {
    const before = toRule(await requireRule(owner, id));
    await assertTeam(owner, body.memberIds, before.memberIds);
    return toRule(await prisma.socialChatAssignRule.update({ where: { id }, data: body }));
  },

  async removeRule(owner: AutoOwner, id: string): Promise<void> {
    await requireRule(owner, id);
    await prisma.socialChatAssignRule.delete({ where: { id } });
  },

  /** `ids` in their new order. A rule that someone else just added goes last. */
  async orderRules(owner: AutoOwner, ids: string[]): Promise<void> {
    const { organizationId, customerId } = owner;
    const rules = await prisma.socialChatAssignRule.findMany({
      where: { organizationId, customerId },
      orderBy: IN_ORDER,
      select: { id: true },
    });
    const known = rules.map((rule) => rule.id);
    const order = [
      ...ids.filter((id) => known.includes(id)),
      ...known.filter((id) => !ids.includes(id)),
    ];
    await prisma.$transaction(
      order.map((id, index) =>
        prisma.socialChatAssignRule.update({ where: { id }, data: { position: index + 1 } })
      )
    );
  },
};
