import 'server-only';
import { addAutoReplyJob, addEchoJob, type InboxEchoJob } from './inbox-auto.queue';
import { inboxAutoRepository } from './inbox-auto.repository';
import type { StoredInbound } from './store-inbound';

/** Comments older than this get no automatic answer, e.g. when Meta delivers late. */
const COMMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Never throws: a problem here must not stop a person's reply or an incoming message. */
export async function isAutoReplyOn(
  organizationId: string,
  customerId: string | null
): Promise<boolean> {
  if (!customerId) return false;
  try {
    return await inboxAutoRepository.isEnabled(organizationId, customerId);
  } catch (error) {
    console.error('[inbox] could not read the auto reply switch', error);
    return false;
  }
}

/** Queues an automatic answer when the client has it switched on. Runs beside the webhook. */
export async function queueAutoReply(
  owner: { organizationId: string; customerId: string | null },
  stored: StoredInbound
): Promise<void> {
  const { organizationId, customerId } = owner;
  if (!customerId || !(await isAutoReplyOn(organizationId, customerId))) return;
  try {
    const { threadId, messageId } = stored;
    await addAutoReplyJob({ organizationId, customerId, threadId, messageId });
  } catch (error) {
    console.error('[inbox] could not queue an auto reply', error);
  }
}

export async function queueEcho(
  echo: Omit<InboxEchoJob, 'customerId'> & { customerId: string | null }
): Promise<void> {
  const { customerId } = echo;
  if (!customerId || !(await isAutoReplyOn(echo.organizationId, customerId))) return;
  try {
    await addEchoJob({ ...echo, customerId });
  } catch (error) {
    console.error('[inbox] could not queue an echo', error);
  }
}

/**
 * The post a comment stands under. For a boosted Instagram post Meta sends the id of the ad's copy
 * and names the real post beside it.
 */
export function commentPostId(value: Record<string, unknown>): string | null {
  const media = value.media as { id?: string; original_media_id?: string } | undefined;
  return String(media?.original_media_id || media?.id || value.post_id || '') || null;
}

/**
 * Only a new comment directly under a post gets an automatic answer. Replies under a comment are
 * left alone: our own answers arrive as such replies, and answering them would never end.
 */
export function mayAnswerComment(
  value: Record<string, unknown>,
  account: { id: string; username?: string | null },
  now = Date.now()
): boolean {
  // Page `feed` also reports likes, posts and edits.
  if (value.item !== undefined && value.item !== 'comment') return false;
  if (value.verb !== undefined && value.verb !== 'add') return false;
  if (value.parent_id && value.parent_id !== value.post_id) return false;
  const from = (value.from as { id?: string; username?: string } | undefined) ?? {};
  if (from.id === account.id) return false;
  if (account.username && from.username?.toLowerCase() === account.username.toLowerCase()) {
    return false;
  }
  const createdAt = Number(value.created_time) * 1000;
  return !(createdAt > 0) || now - createdAt < COMMENT_MAX_AGE_MS;
}
