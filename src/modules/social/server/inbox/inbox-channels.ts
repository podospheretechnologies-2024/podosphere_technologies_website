import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { HttpError } from '@/shared/server/http-error';
import type { ClientScope } from '@/shared/server/client-scope';
import type { OutgoingFile } from './inbox-files.service';
import { metaInboxChannel } from './meta-channel';
import { websiteInboxChannel } from './website-channel';

/** The chat a message goes out on, as far as a channel needs to know it. */
export interface ChannelThread {
  organizationId: string;
  customerId: string | null;
  platform: string;
  channelInternalId: string | null;
  /** The person: PSID, IGSID, a website conversation id, or later a phone number. */
  externalId: string;
}

export interface SentMessage {
  /** The message's id at the platform. */
  externalId: string | null;
  /** The connected account it went out from. A website has none. */
  integration?: Pick<SocialIntegration, 'id' | 'internalId'>;
}

/**
 * What the chat inbox needs from a messaging service. Instagram and Facebook use Meta's API; a
 * website visitor's browser fetches the answer itself. To add WhatsApp chats from RockitCRM:
 * implement this for 'whatsapp', register it below, and hand its incoming messages to
 * `storeInbound`. See docs/CHAT_SERVICE.md.
 */
export interface InboxChannel {
  /** Answer under a comment, for everyone to see. */
  replyToComment(
    scope: ClientScope,
    thread: ChannelThread,
    commentId: string,
    text: string
  ): Promise<SentMessage>;
  /** Direct message to a person who wrote to us. */
  sendDirect(scope: ClientScope, thread: ChannelThread, text: string): Promise<SentMessage>;
  /**
   * One photo, video or PDF, as a message of its own, to a person who wrote to us. A service without
   * this takes no files.
   */
  sendFile?(scope: ClientScope, thread: ChannelThread, file: OutgoingFile): Promise<SentMessage>;
  /** The one private message Meta allows to a person who commented. */
  sendPrivateReply(
    scope: ClientScope,
    thread: ChannelThread,
    commentId: string,
    text: string
  ): Promise<SentMessage>;
}

const CHANNELS: Record<string, InboxChannel> = {
  instagram: metaInboxChannel,
  facebook: metaInboxChannel,
  website: websiteInboxChannel,
};

export function channelFor(platform: string): InboxChannel {
  const channel = CHANNELS[platform];
  if (!channel) {
    throw new HttpError(400, `Replies to ${platform} chats are not connected in this inbox yet.`);
  }
  return channel;
}
