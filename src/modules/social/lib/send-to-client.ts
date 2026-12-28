import { isOnHold } from '../config/hold';
import { publishProblem } from '../config/publish-rules';
import type { PostListItem } from '../types/post';
import { withPostFormat } from './post-media';

function looksReady(post: PostListItem): boolean {
  if (isOnHold(post.content)) return false;
  if (post.mediaBrief && post.media.length === 0) return false;
  const media = withPostFormat(post.media);
  return publishProblem(post.channel.providerIdentifier, { ...post, media }) === null;
}

/**
 * The drafts of one client that still have to go to them, by post group: `ready` for the number on
 * the button, `open` the ones that need work first. Only a first look: the server checks each post
 * again before the confirm step.
 */
export function draftsToSend(
  posts: readonly PostListItem[],
  customerId: string,
  now: Date = new Date()
): { ready: string[]; open: string[] } {
  const isReady = new Map<string, boolean>();
  for (const post of posts) {
    if (post.state !== 'draft' || post.customerId !== customerId) continue;
    if (post.approvalStep === 'CLIENT' || post.approvalStep === 'APPROVED') continue;
    if (new Date(post.publishDate) < now) continue;
    const ready = post.approvalStep !== 'REJECTED' && looksReady(post);
    isReady.set(post.group, ready && (isReady.get(post.group) ?? true));
  }
  const groups = [...isReady];
  return {
    ready: groups.flatMap(([group, ready]) => (ready ? [group] : [])),
    open: groups.flatMap(([group, ready]) => (ready ? [] : [group])),
  };
}
