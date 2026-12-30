import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ownedWhere } from '@/shared/server/own-scope';
import type { ChatAdSource } from '../../types/meta-events';
import { asJson, asText, isJson } from './meta-event.parse';

/** Events that can say which ad brought the person. */
const SOURCE_FIELDS = ['message_referral', 'messaging_referrals', 'messaging_postbacks'];

function readAdSource(payload: unknown, at: Date): ChatAdSource | null {
  const value = asJson(payload);
  const referral = isJson(value.referral)
    ? value.referral
    : asJson(asJson(value.postback).referral);
  const adId = asText(referral.ad_id);
  if (!adId) return null;
  return { adId, title: asText(asJson(referral.ads_context_data).ad_title), at: at.toISOString() };
}

/** The ad that last brought this person to the chat, or null. */
export async function findChatAdSource(
  scope: ClientScope,
  threadId: string
): Promise<ChatAdSource | null> {
  const thread = await prisma.socialInboxThread.findFirst({
    where: ownedWhere(scope, 'thread', { id: threadId }),
    select: { id: true, platform: true, externalId: true, channelInternalId: true },
  });
  if (!thread) throw new HttpError(404, 'Thread not found');
  const object = { facebook: 'page', instagram: 'instagram' }[thread.platform];
  if (!object) return null;

  const events = await prisma.socialMetaEvent.findMany({
    where: {
      organizationId: scope.organizationId,
      object,
      field: { in: SOURCE_FIELDS },
      OR: [
        { threadId: thread.id },
        // A referral that came before the chat existed has no thread yet.
        ...(thread.channelInternalId
          ? [
              {
                threadId: null,
                accountId: thread.channelInternalId,
                payload: { path: '$.sender.id', equals: thread.externalId },
              },
            ]
          : []),
      ],
    },
    orderBy: { eventAt: 'desc' },
    take: 20,
    select: { payload: true, eventAt: true },
  });
  for (const event of events) {
    const source = readAdSource(event.payload, event.eventAt);
    if (source) return source;
  }
  return null;
}
