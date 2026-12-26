import type { SocialApprovalStep } from '@/generated/prisma/client';

export interface DraftThread {
  integrationId: string;
  firstComment: string | null;
  values: { content: string; media: { id: string }[] }[];
}

// What the client sees when reviewing. Moving the date or changing a tag is not a new version.
export function contentKey(threads: DraftThread[]): string {
  return JSON.stringify(
    threads
      .map((thread) => [
        thread.integrationId,
        thread.firstComment?.trim() || null,
        thread.values.map((value) => [value.content.trim(), value.media.map((item) => item.id)]),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  );
}

/**
 * Approval step of a draft after an edit. A draft in review stays in review; when the
 * content the client is looking at changes, it goes back to the agency's own review
 * so a new version is only sent to the client on purpose.
 */
export function stepAfterDraftEdit(
  step: SocialApprovalStep | null,
  before: DraftThread[],
  after: DraftThread[]
): SocialApprovalStep | null {
  if (step === 'CLIENT') {
    return contentKey(before) === contentKey(after) ? 'CLIENT' : 'INTERNAL';
  }
  return step === 'INTERNAL' ? 'INTERNAL' : null;
}
