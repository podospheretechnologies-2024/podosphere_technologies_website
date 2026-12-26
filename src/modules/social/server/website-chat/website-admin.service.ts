import 'server-only';
import type { SocialWebsiteChannel } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import {
  scopeWhere,
  singleAssignedCustomerId,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import type {
  WebsiteChannelItem,
  WebsiteChannelList,
  WebsiteChannelWithKey,
} from '../../types/website-chat';
import type { AutoOwner } from '../inbox/inbox-auto-admin.service';
import type { SaveWebsiteChannelBody, UpdateWebsiteChannelBody } from './website-chat.schema';
import { newWebsiteKey } from './website-key';

const CHANNELS_PER_CLIENT = 3;
const RECENT_DAYS = 30;

/** Counts chats that still exist: a deleted one is really gone. */
const withRecentChats = () => ({
  _count: {
    select: {
      visitors: {
        where: { createdAt: { gte: new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000) } },
      },
    },
  },
});

function toItem(row: SocialWebsiteChannel & { _count: { visitors: number } }): WebsiteChannelItem {
  return {
    id: row.id,
    clientId: row.customerId,
    name: row.name,
    siteUrl: row.siteUrl,
    keyPrefix: row.keyPrefix,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    recentChats: row._count.visitors,
  };
}

const channelWhere = ({ organizationId, customerId }: AutoOwner) => ({
  organizationId,
  customerId,
  deletedAt: null,
});

async function requireChannel(owner: AutoOwner, id: string): Promise<void> {
  const row = await prisma.socialWebsiteChannel.findFirst({
    where: { id, ...channelWhere(owner) },
    select: { id: true },
  });
  if (!row) throw new HttpError(404, 'Website chat not found');
}

/** The key is never part of it. */
const audit = (action: string, targetId: string) =>
  logAudit({ action: `website_chat.${action}`, targetType: 'SocialWebsiteChannel', targetId });

/** Callers check the role first. Writes take one client, see `requireAutoOwner`. */
export const websiteAdminService = {
  async list(scope: ClientScope, canEdit: boolean): Promise<WebsiteChannelList> {
    const customerId = singleAssignedCustomerId(scope);
    if (!customerId) return { canEdit: false, channels: [] };
    const rows = await prisma.socialWebsiteChannel.findMany({
      where: channelWhere({ organizationId: scope.organizationId, customerId }),
      orderBy: { createdAt: 'asc' },
      include: withRecentChats(),
    });
    return { canEdit, channels: rows.map(toItem) };
  },

  async create(
    owner: AutoOwner,
    input: SaveWebsiteChannelBody,
    userId: string
  ): Promise<WebsiteChannelWithKey> {
    const used = await prisma.socialWebsiteChannel.count({ where: channelWhere(owner) });
    if (used >= CHANNELS_PER_CLIENT) {
      throw new HttpError(400, `Up to ${CHANNELS_PER_CLIENT} websites per client`);
    }
    const { key, ...stored } = newWebsiteKey();
    const row = await prisma.socialWebsiteChannel.create({
      data: {
        organizationId: owner.organizationId,
        customerId: owner.customerId,
        name: input.name,
        siteUrl: input.siteUrl,
        createdById: userId,
        ...stored,
      },
      include: withRecentChats(),
    });
    await audit('created', row.id);
    return { ...toItem(row), key };
  },

  async update(
    owner: AutoOwner,
    id: string,
    input: UpdateWebsiteChannelBody
  ): Promise<WebsiteChannelItem> {
    await requireChannel(owner, id);
    const row = await prisma.socialWebsiteChannel.update({
      where: { id },
      data: { name: input.name, siteUrl: input.siteUrl, active: input.active },
      include: withRecentChats(),
    });
    await audit('updated', id);
    return toItem(row);
  },

  /** The old key stops working at once. */
  async newKey(owner: AutoOwner, id: string): Promise<WebsiteChannelWithKey> {
    await requireChannel(owner, id);
    const { key, ...stored } = newWebsiteKey();
    const row = await prisma.socialWebsiteChannel.update({
      where: { id },
      data: stored,
      include: withRecentChats(),
    });
    await audit('key_changed', id);
    return { ...toItem(row), key };
  },

  /** Its chats stay readable for the team until they are old enough to be deleted. */
  async remove(owner: AutoOwner, id: string): Promise<void> {
    await requireChannel(owner, id);
    await prisma.socialWebsiteChannel.update({
      where: { id },
      data: { active: false, deletedAt: new Date() },
    });
    await audit('removed', id);
  },

  /** For a visitor who asks by email or phone. Everything about the chat goes for good. */
  async deleteVisitorChat(scope: ClientScope, threadId: string): Promise<void> {
    const thread = await prisma.socialInboxThread.findFirst({
      where: { id: threadId, ...scopeWhere(scope) },
      select: { platform: true },
    });
    if (!thread) throw new HttpError(404, 'Thread not found');
    if (thread.platform !== WEBSITE_PLATFORM) {
      throw new HttpError(400, 'Only website chats can be deleted here');
    }
    await prisma.socialInboxThread.deleteMany({
      where: { id: threadId, platform: WEBSITE_PLATFORM },
    });
    await logAudit({
      action: 'website_chat.visitor_deleted',
      targetType: 'SocialInboxThread',
      targetId: threadId,
    });
  },
};
