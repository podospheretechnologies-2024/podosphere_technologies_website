import 'server-only';
import type { SocialMetaEvent } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import {
  mergeExtraMetrics,
  type PostColumnPatch,
  type PostExtraMetrics,
} from '../analytics/extra-metrics';
import { resolveContactName } from '../inbox/inbox.service';
import { metaTime, storeInbound } from '../inbox/store-inbound';
import { notificationService } from '../notifications/notification.service';
import { readAdNotice } from './ad-notice';
import { asJson, asText, type Json } from './meta-event.parse';

const ADS_LINK = '/dashboard/social/ads';
const CHANNELS_LINK = '/dashboard/social/channels';
const AD_NOTICE_HOURS = 24;
const LIVE_NOTICE_HOURS = 1;

export interface Handled {
  /** Saved in `handled_as`, at most 24 characters. */
  as: string;
  threadId?: string | null;
}

type Handler = (event: SocialMetaEvent, payload: Json) => Promise<Handled>;

const STORED: Handled = { as: 'stored' };

const providerOf = (event: SocialMetaEvent) =>
  event.object === 'instagram' ? 'instagram' : 'facebook';

function findChannel(event: SocialMetaEvent) {
  return prisma.socialIntegration.findFirst({
    where: {
      organizationId: event.organizationId,
      providerIdentifier: providerOf(event),
      internalId: event.accountId,
      deletedAt: null,
    },
    select: { id: true, name: true, username: true, customerId: true },
  });
}

/**
 * A bell in the app, no email: Meta can send many of these. The text names no person and quotes
 * nobody, because a notification stays when the event is deleted.
 */
async function tellChannelTeam(
  event: SocialMetaEvent,
  text: (channel: string) => string,
  onceInHours?: number
): Promise<Handled> {
  const channel = await findChannel(event);
  if (!channel) return STORED;
  const content = text(`"${channel.username ?? channel.name}"`);
  const sent = await notificationService.create({
    organizationId: event.organizationId,
    type: 'meta_event',
    content,
    link: CHANNELS_LINK,
    customerId: channel.customerId,
    email: false,
    ...(onceInHours ? { dedupeHours: onceInHours, dedupePrefix: content } : {}),
  });
  return { as: sent ? 'notified' : 'told_before' };
}

const isOwn = (event: SocialMetaEvent, value: Json) =>
  asText(asJson(value.from).id) === event.accountId;

const pageMention: Handler = async (event, value) => {
  if (isOwn(event, value)) return STORED;
  if (value.verb !== undefined && value.verb !== 'add') return STORED;
  const where = value.item === 'comment' || value.comment_id ? 'a comment' : 'a post';
  return tellChannelTeam(
    event,
    (page) => `Someone mentioned ${page} in ${where} on Facebook. Open Facebook to see it.`
  );
};

const instagramMention: Handler = (event, value) =>
  tellChannelTeam(
    event,
    (account) =>
      `Someone mentioned ${account} in ${value.comment_id ? 'a comment' : 'a post'} on Instagram. Open Instagram to see it.`
  );

const rating: Handler = async (event, value) => {
  // Comments and reactions under a review come in on the same field.
  if (value.item !== undefined && value.item !== 'rating') return STORED;
  if (value.verb !== undefined && value.verb !== 'add') return STORED;
  const stars = Number(value.rating);
  const kind =
    value.recommendation_type === 'positive'
      ? 'Someone recommends'
      : value.recommendation_type === 'negative'
        ? 'Someone does not recommend'
        : stars >= 1 && stars <= 5
          ? `New ${stars}-star review for`
          : 'New review for';
  return tellChannelTeam(event, (page) => `${kind} ${page} on Facebook. Open Facebook to answer.`);
};

const liveComment: Handler = async (event, value) => {
  if (isOwn(event, value)) return STORED;
  return tellChannelTeam(
    event,
    (account) => `People are commenting on the live video of ${account} on Instagram.`,
    LIVE_NOTICE_HOURS
  );
};

async function findThreadId(event: SocialMetaEvent, value: Json): Promise<string | null> {
  const externalId = asText(asJson(value.sender).id);
  if (!externalId) return null;
  const thread = await prisma.socialInboxThread.findUnique({
    where: {
      organizationId_platform_externalId: {
        organizationId: event.organizationId,
        platform: providerOf(event),
        externalId,
      },
    },
    select: { id: true },
  });
  return thread?.id ?? null;
}

/** Someone pressed a button in the chat (Get started, a menu entry). It needs a person's answer. */
const postback: Handler = async (event, value) => {
  const sender = asText(asJson(value.sender).id);
  const button = asJson(value.postback);
  if (!sender || sender === event.accountId) return STORED;
  const platform = providerOf(event);
  await storeInbound({
    organizationId: event.organizationId,
    customerId: event.customerId,
    platform,
    kind: 'dm',
    channelInternalId: event.accountId,
    contactExternalId: sender,
    messageExternalId: asText(button.mid) ?? `postback_${event.dedupeKey.slice(0, 40)}`,
    body: `[Button] ${asText(button.title) ?? ''}`.trim(),
    sentAt: metaTime(value.timestamp),
    lookUpName: () => resolveContactName(event.accountId, platform, sender),
    needsReply: true,
  });
  return { as: 'inbox', threadId: await findThreadId(event, value) };
};

/** The chat that an ad or link started, so the inbox can show where the person came from. */
const referral: Handler = async (event, value) => ({
  as: 'referral',
  threadId: await findThreadId(event, value),
});

const STORY_TAPS = {
  taps_forward: 'tap_forward',
  taps_back: 'tap_back',
  exits: 'tap_exit',
  swipe_forward: 'swipe_forward',
} as const;

function count(value: unknown): number | undefined {
  const text = asText(value);
  const number = text === null ? NaN : Number(text);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : undefined;
}

/** Final numbers of a story, sent when it ends. */
const storyInsights: Handler = async (event, value) => {
  const mediaId = asText(value.media_id);
  const channel = mediaId ? await findChannel(event) : null;
  if (!mediaId || !channel) return STORED;

  const navigation: Record<string, number> = {};
  for (const [name, key] of Object.entries(STORY_TAPS)) {
    const taps = count(value[name]);
    if (taps !== undefined) navigation[key] = taps;
  }
  const replies = count(value.replies);
  const reach = count(value.reach);
  const impressions = count(value.impressions);
  const patch: PostExtraMetrics = {
    ...(Object.keys(navigation).length > 0 ? { navigation } : {}),
    ...(replies !== undefined ? { replies } : {}),
  };
  const columns: PostColumnPatch = {
    ...(reach !== undefined ? { reach } : {}),
    ...(impressions !== undefined ? { impressions } : {}),
  };
  if (Object.keys(patch).length + Object.keys(columns).length === 0) return STORED;
  const saved = await mergeExtraMetrics(channel.id, mediaId, patch, columns);
  return { as: saved ? 'story_numbers' : 'story_not_saved' };
};

/** Only for owners and admins (no client on the notification), like the budget alerts of the Ads page. */
const adNotice: Handler = async (event, value) => {
  const account = await prisma.adAccount.findFirst({
    where: { externalId: event.accountId, organizationId: event.organizationId },
    select: { name: true },
  });
  if (!account) return STORED;
  const { label, subject, message } = readAdNotice(event.field, value);
  const start = `${account.name} (${event.accountId}): ${label}${subject ? `, ${subject}` : ''}.`;
  const sent = await notificationService.create({
    organizationId: event.organizationId,
    type: 'meta_event',
    content: message ? `${start} ${message}` : start,
    link: ADS_LINK,
    email: false,
    dedupeHours: AD_NOTICE_HOURS,
    dedupePrefix: start,
  });
  return { as: sent ? 'notified' : 'told_before' };
};

const HANDLERS: Record<string, Handler> = {
  'page:mention': pageMention,
  'instagram:mentions': instagramMention,
  'page:ratings': rating,
  'instagram:live_comments': liveComment,
  'page:messaging_postbacks': postback,
  'instagram:messaging_postbacks': postback,
  'page:messaging_referrals': referral,
  'instagram:messaging_referrals': referral,
  'page:message_referral': referral,
  'instagram:message_referral': referral,
  'instagram:story_insights': storyInsights,
};

/** Null: this kind of event is only stored. */
export function handlerFor(object: string, field: string): Handler | null {
  if (object === 'ad_account') return adNotice;
  return HANDLERS[`${object}:${field}`] ?? null;
}
