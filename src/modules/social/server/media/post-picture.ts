import 'server-only';
import { readPostMedia } from '../../lib/post-media';
import { mediaRepository } from './media.repository';

export interface PostPicture {
  imageUrl: string | null;
  /** Only when a video has no cover picture. */
  videoUrl: string | null;
}

interface PostWithMedia {
  id: string;
  media: unknown;
}

const NONE: PostPicture = { imageUrl: null, videoUrl: null };

/** The id of the first file; `readPostMedia` leaves it out. */
function firstFileId(media: unknown): string | null {
  const id = Array.isArray(media) ? (media[0] as { id?: unknown } | null)?.id : null;
  return typeof id === 'string' ? id : null;
}

/**
 * The picture that stands for each post: its first image, or the cover of its video. `small` takes
 * the ready-made feed size of an image instead of the file as it was uploaded.
 */
export async function postPictures(
  organizationId: string,
  posts: readonly PostWithMedia[],
  { small = false }: { small?: boolean } = {}
): Promise<Map<string, PostPicture>> {
  const ids = [...new Set(posts.flatMap((post) => firstFileId(post.media) ?? []))];
  const files = ids.length > 0 ? await mediaRepository.findManyByIds(organizationId, ids) : [];
  const fileById = new Map(files.map((file) => [file.id, file]));
  return new Map(
    posts.map((post) => {
      const [first] = readPostMedia(post.media);
      if (!first) return [post.id, NONE];
      const file = fileById.get(firstFileId(post.media) ?? '');
      if (first.type === 'video') {
        const cover = file?.thumbnail ?? null;
        return [post.id, { imageUrl: cover, videoUrl: cover ? null : first.url }];
      }
      const isFeedCrop = file?.variantKey === 'ig_feed';
      const imageUrl = (small && isFeedCrop && file?.variantPath) || first.url;
      return [post.id, { imageUrl, videoUrl: null }];
    })
  );
}
