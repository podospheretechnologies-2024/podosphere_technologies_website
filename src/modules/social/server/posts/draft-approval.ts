import type { SocialApprovalStep } from '@/generated/prisma/client';
import { channelOptionsKey, type ChannelOptions } from '../../config/channel-options';

export interface DraftThread {
  integrationId: string;
  firstComment: string | null;
  values: { content: string; media: { id: string }[] }[];
  options?: ChannelOptions | null;
}

// What the client sees when reviewing. Moving the date or changing a tag is not a new version.
// Channel options only count when there are any, so older posts keep the key they had.
export function contentKey(threads: DraftThread[]): string {
  return JSON.stringify(
    threads
      .map((thread) => [
        thread.integrationId,
        thread.firstComment?.trim() || null,
        thread.values.map((value) => [value.content.trim(), value.media.map((item) => item.id)]),
        ...optionsPart(thread.options),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  );
}

function optionsPart(options: ChannelOptions | null | undefined): string[] {
  const key = channelOptionsKey(options);
  return key ? [key] : [];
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
