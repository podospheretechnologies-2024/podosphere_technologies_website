import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ownWhere } from '@/shared/server/own-scope';
import { INBOX_AUTO_RULES_MAX, type InboxPlatform } from '../../config/inbox';
import type {
  InboxAutoOverview,
  InboxAutoRuleItem,
  InboxAutoSettings,
  InboxAutoTestInput,
  InboxAutoTestResult,
} from '../../types/inbox';
import { listAutoChannels, listAutoPosts } from './inbox-auto.posts';
import { inboxAutoRepository, toAutoRule, toAutoSettings } from './inbox-auto.repository';
import type { SaveInboxAutoRuleBody, SaveInboxAutoSettingsBody } from './inbox-auto.schema';
import { inboxAutoService } from './inbox-auto.service';
import { assertInboxAssignee } from './inbox-members';

export interface AutoOwner {
  organizationId: string;
  customerId: string;
}

/** Auto replies always belong to one client, so "All clients" has to be narrowed first. */
export async function requireAutoOwner(scope: ClientScope): Promise<AutoOwner & { name: string }> {
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Pick one client first');
  const client = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId: scope.organizationId, deletedAt: null },
    select: { name: true },
  });
  if (!client) throw new HttpError(404, 'Client not found');
  return { organizationId: scope.organizationId, customerId, name: client.name };
}

async function requireRule({ organizationId, customerId }: AutoOwner, id: string) {
  const rule = await inboxAutoRepository.findRule(organizationId, customerId, id);
  if (!rule) throw new HttpError(404, 'Rule not found');
  return rule;
}

/** A rule for one post needs a post of this client, and works only where that post stands. */
async function withPost(
  { organizationId, customerId }: AutoOwner,
  body: SaveInboxAutoRuleBody
): Promise<SaveInboxAutoRuleBody> {
  const { postExternalId } = body;
  if (!postExternalId) return body;
  const channels = await listAutoChannels(organizationId, customerId);
  const posts = await listAutoPosts(channels, [postExternalId]);
  const post = posts.find((item) => item.externalId === postExternalId);
  if (!post) throw new HttpError(400, 'Pick a published post of this client');
  return { ...body, platform: post.platform };
}

export const inboxAutoAdminService = {
  async overview(scope: ClientScope, canEdit: boolean): Promise<InboxAutoOverview> {
    const { organizationId, customerId, name } = await requireAutoOwner(scope);
    const [settings, rules, channels, logs] = await Promise.all([
      inboxAutoRepository.findSettings(organizationId, customerId),
      inboxAutoRepository.listRules(organizationId, customerId),
      listAutoChannels(organizationId, customerId),
      inboxAutoRepository.listLogs(organizationId, customerId, ownWhere(scope, 'thread')),
    ]);
    const limitedTo = rules.flatMap((rule) => rule.postExternalId ?? []);
    return {
      clientId: customerId,
      clientName: name,
      channels: channels.map((row) => ({
        id: row.id,
        platform: row.providerIdentifier,
        name: row.name,
        needsReconnect: row.refreshNeeded,
      })),
      canEdit,
      settings: toAutoSettings(settings),
      rules: rules.map(toAutoRule),
      posts: await listAutoPosts(channels, limitedTo),
      recent: logs.map((row) => ({
        id: row.id,
        threadId: row.threadId,
        contactName: row.thread.contactName,
        platform: row.thread.platform,
        ruleName: row.rule?.name ?? null,
        action: row.action,
        status: row.status,
        body: row.body,
        error: row.error,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  },

  async saveSettings(
    owner: AutoOwner,
    body: SaveInboxAutoSettingsBody,
    userId: string
  ): Promise<{ settings: InboxAutoSettings; switched: 'on' | 'off' | null }> {
    const { organizationId, customerId } = owner;
    const before = await inboxAutoRepository.findSettings(organizationId, customerId);
    const wasOn = before?.enabled ?? false;
    if (body.enabled && !wasOn) {
      const rules = await inboxAutoRepository.listRules(organizationId, customerId, true);
      if (rules.length === 0) throw new HttpError(400, 'Add a rule before switching on');
    }
    // Every save sends the person along. Someone who lost access must not stop a switch-off.
    if (body.assigneeId && body.assigneeId !== before?.assigneeId) {
      await assertInboxAssignee(organizationId, body.assigneeId, [customerId]);
    }
    const row = await inboxAutoRepository.saveSettings(organizationId, customerId, {
      ...body,
      enabledAt: body.enabled ? (wasOn ? (before?.enabledAt ?? null) : new Date()) : null,
      enabledById: body.enabled ? (wasOn ? (before?.enabledById ?? null) : userId) : null,
    });
    return {
      settings: toAutoSettings(row),
      switched: body.enabled === wasOn ? null : body.enabled ? 'on' : 'off',
    };
  },

  async createRule(owner: AutoOwner, body: SaveInboxAutoRuleBody): Promise<InboxAutoRuleItem> {
    const { organizationId, customerId } = owner;
    if (
      (await inboxAutoRepository.countRules(organizationId, customerId)) >= INBOX_AUTO_RULES_MAX
    ) {
      throw new HttpError(400, `Up to ${INBOX_AUTO_RULES_MAX} rules per client`);
    }
    const rule = await withPost(owner, body);
    return toAutoRule(await inboxAutoRepository.createRule(organizationId, customerId, rule));
  },

  async updateRule(
    owner: AutoOwner,
    id: string,
    body: SaveInboxAutoRuleBody
  ): Promise<InboxAutoRuleItem> {
    const { postExternalId, platform } = await requireRule(owner, id);
    // A rule can still be edited or switched off when its post is no longer stored.
    const samePost = body.postExternalId !== null && body.postExternalId === postExternalId;
    const rule = samePost
      ? { ...body, platform: platform as InboxPlatform | null }
      : await withPost(owner, body);
    return toAutoRule(await inboxAutoRepository.updateRule(id, rule));
  },

  async removeRule(owner: AutoOwner, id: string): Promise<void> {
    await requireRule(owner, id);
    await inboxAutoRepository.removeRule(id);
  },

  async test(scope: ClientScope, input: InboxAutoTestInput): Promise<InboxAutoTestResult> {
    return inboxAutoService.preview(await requireAutoOwner(scope), input);
  },
};
