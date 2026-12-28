import 'server-only';
import type { SocialPostState } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { readPostMedia } from '../../lib/post-media';
import { firstWords } from '../../lib/post-title';
import type { GridPostState, InstagramGrid } from '../../types/bio';
import { postPictures } from '../media/post-picture';

/** Twenty rows of three; nobody plans further by eye. */
const GRID_POSTS = 60;
/** Stories are only known after reading, so a few more are read than shown. */
const READ_POSTS = 150;

const GRID_STATES: Partial<Record<SocialPostState, GridPostState>> = {
  PUBLISHED: 'published',
  QUEUE: 'scheduled',
  DRAFT: 'planned',
};

/**
 * How the profile of one Instagram channel will look: what is out, scheduled and planned, the newest
 * first. Not `postService.listRange`: that reads every channel of the client, 45 days at a time.
 * Instagram itself is not asked, so posts from outside the app are missing.
 */
export async function instagramGrid(
  scope: ClientScope,
  channelId: string,
  now = new Date()
): Promise<InstagramGrid> {
  const channel = await prisma.socialIntegration.findFirst({
    where: {
      ...scopeWhere(scope),
      id: channelId,
      providerIdentifier: 'instagram',
      deletedAt: null,
    },
    select: { id: true, name: true, username: true, picture: true },
  });
  if (!channel) throw new HttpError(404, 'This Instagram channel no longer exists');

  const rows = await prisma.socialPost.findMany({
    where: {
      ...scopeWhere(scope),
      integrationId: channel.id,
      parentPostId: null,
      deletedAt: null,
      OR: [
        { state: { in: ['PUBLISHED', 'QUEUE'] } },
        // A draft whose day has passed is not planned any more.
        { state: 'DRAFT', publishDate: { gte: now } },
      ],
    },
    select: { id: true, group: true, state: true, publishDate: true, content: true, media: true },
    orderBy: [{ publishDate: 'desc' }, { createdAt: 'desc' }],
    take: READ_POSTS,
  });
  const onGrid = rows
    .map((row) => ({ row, media: readPostMedia(row.media) }))
    .filter(({ media }) => media[0]?.format !== 'story')
    .slice(0, GRID_POSTS);
  const pictures = await postPictures(
    scope.organizationId,
    onGrid.map(({ row }) => row)
  );
  return {
    channel,
    posts: onGrid.map(({ row, media }) => ({
      id: row.id,
      group: row.group,
      state: GRID_STATES[row.state]!,
      date: row.publishDate.toISOString(),
      ...pictures.get(row.id)!,
      isReel: media[0]?.format === 'reel',
      isCarousel: media.length > 1,
      text: firstWords(row.content),
    })),
  };
}
