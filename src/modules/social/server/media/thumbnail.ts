import 'server-only';
import type { SocialMedia } from '@/generated/prisma/client';

type Owned = Pick<SocialMedia, 'customerId'>;

/**
 * Why this file cannot be the thumbnail of a post, or null when it can. It has to be a picture of the
 * post's client or of the agency itself. A file of the client whose media the post already has is
 * fine too: a channel that moves to another client takes its posts along, but not their files.
 * Load the row with the organization's id, so a file of another workspace is not found at all.
 */
export function thumbnailProblem(
  thumbnail: Pick<SocialMedia, 'type' | 'customerId'> | undefined,
  customerId: string | null,
  attached: readonly Owned[]
): string | null {
  const owners = [null, customerId, ...attached.map((item) => item.customerId)];
  if (!thumbnail || !owners.includes(thumbnail.customerId)) {
    return 'The thumbnail is not in the media library of this client';
  }
  return thumbnail.type === 'IMAGE' ? null : 'The thumbnail must be a picture';
}
