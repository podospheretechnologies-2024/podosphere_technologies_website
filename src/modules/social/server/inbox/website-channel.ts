import 'server-only';
import type { SocialWebsiteVisitor } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { InboxThreadDetail } from '../../types/inbox';
import type { WebsiteVisitorInfo } from '../../types/website-chat';
import type { InboxChannel, SentMessage } from './inbox-channels';

/** What a visitor row needs besides itself to say whether an answer can reach the person. */
export const VISITOR_CHANNEL = {
  channel: { select: { siteUrl: true, active: true, deletedAt: true } },
} as const;

type Visitor = Pick<SocialWebsiteVisitor, 'endedAt'> & {
  channel: { active: boolean; deletedAt: Date | null };
};

/** Why an answer would not reach the visitor, or null. */
function blockedReason(visitor: Visitor | null): string | null {
  if (!visitor || visitor.endedAt) return 'The visitor ended this chat.';
  if (!visitor.channel.active || visitor.channel.deletedAt) {
    return 'Website chat is switched off for this website.';
  }
  return null;
}

const noComments = async (): Promise<never> => {
  throw new HttpError(400, 'A website chat has no comments.');
};

/** Nothing is sent from here: the stored answer is fetched by the visitor's browser. */
export const websiteInboxChannel: InboxChannel = {
  replyToComment: noComments,
  sendPrivateReply: noComments,

  async sendDirect(_scope, thread): Promise<SentMessage> {
    const visitor = await prisma.socialWebsiteVisitor.findUnique({
      where: { id: thread.externalId },
      include: VISITOR_CHANNEL,
    });
    const reason = blockedReason(visitor);
    if (reason) throw new HttpError(400, `${reason} A reply would not reach them.`);
    return { externalId: null };
  },
};

export function websiteReplyOptions(
  visitor: Visitor | null
): Pick<
  InboxThreadDetail,
  'canReplyAs' | 'dmBlockedReason' | 'filesBlockedReason' | 'dmWindowEndsAt'
> {
  const reason = blockedReason(visitor);
  return {
    canReplyAs: reason ? [] : ['dm'],
    dmBlockedReason: reason,
    filesBlockedReason: 'Files cannot be sent in a website chat.',
    dmWindowEndsAt: null,
  };
}

export function toVisitorInfo(visitor: SocialWebsiteVisitor, siteUrl: string): WebsiteVisitorInfo {
  return {
    name: visitor.name,
    phone: visitor.phone,
    pagePath: visitor.pagePath,
    siteUrl,
    lastSeenAt: visitor.lastSeenAt.toISOString(),
    endedAt: visitor.endedAt?.toISOString() ?? null,
  };
}
