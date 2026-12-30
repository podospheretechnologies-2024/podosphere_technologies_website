import 'server-only';
import { addLocalDays, fromLocal, toLocal } from '@/shared/lib/zoned-time';
import { todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { GrowthClient } from '../growth/growth-scope';
import { mediaRepository } from '../media/media.repository';
import { postService } from '../posts/post.service';
import { creatorStore, dayOf, mayReuse } from './creators.data';
import { findDeliverable } from './creators.service';

const DRAFT_MINUTE = 11 * 60;
const HOUR_MS = 60 * 60 * 1000;

/** Where a client most likely posts a creator's content; any other channel is better than none. */
const PREFERRED = ['instagram', 'facebook'];

async function draftChannel({ organizationId, customerId }: GrowthClient) {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null, disabled: false, inBetweenSteps: false },
    select: { id: true, name: true, providerIdentifier: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const provider of PREFERRED) {
    const channel = channels.find((row) => row.providerIdentifier === provider);
    if (channel) return channel;
  }
  if (!channels[0]) throw new HttpError(400, 'Connect a channel for this client first.');
  return channels[0];
}

/** Tomorrow at 11:00, or sooner when the permission ends before that. */
function draftDate(until: string | null, today: string, timeZone: string): Date {
  if (until === today) return new Date(Date.now() + HOUR_MS);
  return fromLocal(addLocalDays(toLocal(new Date(), timeZone), 1), DRAFT_MINUTE, timeZone);
}

/**
 * "Make a draft from it": an ordinary draft in the Calendar with the creator's file. It is never
 * scheduled here, and the client's approval works as for any other draft.
 */
export async function draftFromDeliverable(
  gc: GrowthClient,
  id: string
): Promise<{ group: string; channel: string }> {
  const row = await findDeliverable(gc, id);
  if (!row.mediaId) throw new HttpError(400, 'Add the file of the creator first.');
  const { timeZone } = await creatorStore(gc);
  const today = todayIn(timeZone);
  if (!mayReuse(row, today)) {
    throw new HttpError(
      400,
      row.reuseAllowed
        ? 'The permission to use this file has ended. Ask the creator again first.'
        : 'Write down first that the creator allows this client to use the file.'
    );
  }
  if (!(await mediaRepository.findById(gc.scope, row.mediaId))) {
    throw new HttpError(400, 'This file is no longer in the media library.');
  }
  const collab = await prisma.socialCreatorCollab.findFirst({
    where: { id: row.collabId, organizationId: gc.organizationId, customerId: gc.customerId },
  });
  const creator = await prisma.socialCreator.findFirst({
    where: { id: collab?.creatorId, organizationId: gc.organizationId },
  });
  if (!collab || !creator) throw new HttpError(404, 'This creator was not found for this client.');

  const channel = await draftChannel(gc);
  const until = dayOf(row.reuseUntil);
  const { group } = await postService.create(gc.scope, {
    type: 'draft',
    date: draftDate(until, today, timeZone).toISOString(),
    tagIds: [],
    posts: [
      {
        integrationId: channel.id,
        values: [
          {
            content: `By ${creator.instagram ? `@${creator.instagram}` : creator.name}`,
            mediaIds: [row.mediaId],
            delay: 0,
          },
        ],
      },
    ],
  });
  await prisma.socialPost.updateMany({
    where: { organizationId: gc.organizationId, customerId: gc.customerId, group, deletedAt: null },
    // Never published; for whoever finishes the draft.
    data: {
      description: [
        `Content of ${creator.name} (Creators: ${collab.title}).`,
        `Allowed for: ${row.reuseScope}.`,
        until
          ? `The permission ends: do not post it after ${until}.`
          : 'No end date was agreed for the permission.',
      ].join('\n'),
    },
  });
  return { group, channel: channel.name };
}
