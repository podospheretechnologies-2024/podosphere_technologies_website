import type { ClientRights } from '@/shared/config/client-scope';
import type { ApprovalStep, PostState } from '../types/post';

/** What the signed-in user may do with posts of the client on screen. The API checks it again. */
export interface PostRights {
  /** Create posts, save drafts, change or delete a draft, ask for internal review. */
  canDraft: boolean;
  /** Schedule, post now, retry, and change a post that is no longer a draft. */
  canPublish: boolean;
  /** Decide in the internal review and send a post to the client. */
  canApprove: boolean;
}

/** OWNER/ADMIN may do everything, also under "All clients". A MEMBER has the rights of one client. */
export function postRights(
  role: 'OWNER' | 'ADMIN' | 'MEMBER',
  rights: ClientRights | undefined
): PostRights {
  if (role !== 'MEMBER') return { canDraft: true, canPublish: true, canApprove: true };
  return {
    canDraft: Boolean(rights?.draft || rights?.publish),
    canPublish: Boolean(rights?.publish),
    canApprove: Boolean(rights?.approve),
  };
}

/** Edit, move or delete: a draft needs the draft right, any other post the publish right. */
export function canChangePost(rights: PostRights, state: PostState): boolean {
  return state === 'draft' ? rights.canDraft : rights.canPublish;
}

/** Review buttons to show on a post. */
export function approvalButtons(
  rights: PostRights,
  post: {
    state: PostState;
    approvalStep: ApprovalStep | null;
    customerId: string | null;
    clientApproval: boolean;
  }
): { sendInternal: boolean; sendClient: boolean; approve: boolean; reject: boolean } {
  const { approvalStep: step } = post;
  const isDraft = post.state === 'draft';
  const isNew = !step || step === 'REJECTED';
  const mayAsk = rights.canDraft || rights.canApprove;
  // Or a post that waited for the client when their approval was switched off.
  const waitsForAgency = step === 'INTERNAL' || (step === 'CLIENT' && !post.clientApproval);
  return {
    sendInternal: isDraft && Boolean(post.customerId) && isNew && mayAsk,
    sendClient:
      isDraft && Boolean(post.customerId) && (isNew || step === 'INTERNAL') && rights.canApprove,
    // Without the client's approval a yes schedules the post, which needs the publish right.
    approve:
      isDraft && waitsForAgency && rights.canApprove && (post.clientApproval || rights.canPublish),
    reject: isDraft && step === 'INTERNAL' && rights.canApprove,
  };
}

/** Line under the Calendar buttons for people who cannot do everything; null when they can. */
export function postRightsHint(rights: PostRights): string | null {
  if (rights.canPublish) return null;
  return rights.canDraft
    ? 'You can save drafts and send them for review. Scheduling needs the “Schedule / publish” right.'
    : 'View only. Ask an admin for the “Draft posts” right on this client to create posts.';
}
