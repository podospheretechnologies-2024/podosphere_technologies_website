import 'server-only';
import type { Prisma, SocialApprovalStep, SocialPostState } from '@/generated/prisma/client';
import { lastChangeRequest, readClientNotes, type ClientNote } from '../../lib/client-notes';
import type { PortalPostState } from '../../types/portal-content';

/*
 * One rule for every place where a client can read posts: they see what was sent to them, what is
 * agreed and what is live. Drafts and the agency's own review stay inside the agency; of a post the
 * client sent back they only see that the team is working on it, never the unfinished version.
 */

/** Use it in the query, then pass the rows through `clientView`. */
export const CLIENT_VISIBLE_POSTS = {
  OR: [
    { state: { in: ['QUEUE', 'PUBLISHED', 'ERROR'] } },
    { state: 'DRAFT', approvalStep: { in: ['CLIENT', 'REJECTED'] } },
    // Sent back by the client and edited since, whatever its step in the agency is.
    { state: 'DRAFT', settings: { path: '$.clientNotes', array_contains: { kind: 'change' } } },
  ],
} satisfies Prisma.SocialPostWhereInput;

/** `portalDecide` stores this when a client rejects without a reason. */
export const REJECTED_WITHOUT_REASON = 'Changes requested by client';

export interface ClientViewRow {
  group: string;
  state: SocialPostState;
  approvalStep: SocialApprovalStep | null;
  error: string | null;
  settings: unknown;
}

export interface ClientView<T> {
  post: T;
  state: PortalPostState;
  notes: ClientNote[];
  /** The note with which the client asked for a change. */
  change: ClientNote | null;
  /** The agency is changing it: only the date, the channels and `notes` may be shown. */
  working: boolean;
}

/**
 * Leaves out what the client may not see. The agency can reject a draft as well, with a reason
 * meant for the team: a rejection counts as the client's own only when its reason is one of the
 * notes the client left on that post.
 */
export function clientView<T extends ClientViewRow>(posts: readonly T[]): ClientView<T>[] {
  // Notes sit on one channel of the post, and count for all of them.
  const notesOf = new Map<string, ClientNote[]>();
  for (const post of posts) {
    notesOf.set(post.group, [
      ...(notesOf.get(post.group) ?? []),
      ...readClientNotes(post.settings),
    ]);
  }

  return posts.flatMap((post): ClientView<T>[] => {
    const notes = notesOf.get(post.group) ?? [];
    const seen = (
      state: PortalPostState,
      change: ClientNote | null = null,
      working = false
    ): ClientView<T>[] => [{ post, state, notes, change, working }];
    if (post.state === 'PUBLISHED') return seen('published');
    if (post.state === 'QUEUE' || post.state === 'ERROR') return seen('approved');
    if (post.approvalStep === 'CLIENT') return seen('needs_you');
    if (post.approvalStep === 'REJECTED') {
      const reason = post.error?.trim();
      const change = notes.findLast((note) => note.text.trim() === reason) ?? null;
      if (change || reason === REJECTED_WITHOUT_REASON) return seen('changes_asked', change);
    }
    const asked = lastChangeRequest(notes);
    return asked ? seen('changes_asked', asked, true) : [];
  });
}
