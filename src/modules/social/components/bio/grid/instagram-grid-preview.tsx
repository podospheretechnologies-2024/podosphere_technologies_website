'use client';

import { Clapperboard, Images } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { POST_STATUS } from '../../../config/post-status';
import { useChannels } from '../../../hooks/use-channels';
import { useClientScope } from '../../../hooks/use-client-scope';
import { useInstagramGrid } from '../../../hooks/use-instagram-grid';
import { formatPostDate } from '../../../lib/posts.client';
import type { GridPost, GridPostState, InstagramGrid } from '../../../types/bio';
import { ChannelAvatar } from '../../channels/channel-avatar';
import { selectClass } from '../../growth/growth-ui';
import { MediaThumb } from '../../posts/composer/media-thumb';

const BADGES: Record<GridPostState, { label: string; className: string }> = {
  planned: { label: 'Planned', className: 'bg-white text-neutral-950' },
  scheduled: { label: 'Scheduled', className: 'bg-amber-300 text-neutral-950' },
  published: { label: 'Published', className: 'bg-neutral-950/75 text-white' },
  change: { label: POST_STATUS.change.label, className: 'bg-red-700 text-white' },
  failed: { label: POST_STATUS.failed.label, className: 'bg-red-700 text-white' },
};

function Tile({ post, clientId }: { post: GridPost; clientId: string | null }) {
  const badge = BADGES[post.state];
  const query = new URLSearchParams({
    post: post.group,
    ...(clientId ? { client: clientId } : {}),
  });
  const KindIcon = post.isReel ? Clapperboard : post.isCarousel ? Images : null;
  return (
    <li className="min-w-0">
      <Link
        href={`${SOCIAL_BASE_PATH}/calendar?${query}`}
        title={formatPostDate(post.date)}
        className="focus-visible:outline-primary relative block aspect-[3/4] overflow-hidden bg-neutral-200 text-neutral-700 focus-visible:z-10 focus-visible:outline-3"
      >
        {post.imageUrl || post.videoUrl ? (
          <MediaThumb
            media={
              post.imageUrl
                ? { url: post.imageUrl, type: 'image' }
                : { url: post.videoUrl!, type: 'video' }
            }
            sizes="160px"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs">
            <span className="line-clamp-4">{post.text ?? 'No picture yet'}</span>
          </span>
        )}
        {KindIcon && (
          <KindIcon
            aria-label={post.isReel ? 'Reel' : 'Carousel'}
            className="absolute top-1.5 right-1.5 size-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.7)]"
          />
        )}
        <span
          className={cn(
            'absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 text-[11px] leading-tight font-semibold',
            badge.className
          )}
        >
          {badge.label}
        </span>
        <span className="sr-only">
          {formatPostDate(post.date)} {post.text}
        </span>
      </Link>
    </li>
  );
}

export function InstagramGridView({
  grid,
  clientId,
}: {
  grid: InstagramGrid;
  clientId: string | null;
}) {
  const { channel, posts } = grid;
  const count = (state: GridPostState) => posts.filter((post) => post.state === state).length;
  // What will not go out as it is, is not counted as planned.
  const stuck = (['change', 'failed'] as const).filter((state) => count(state) > 0);
  return (
    <div className="w-full max-w-[29rem] overflow-hidden rounded-2xl border border-neutral-200 bg-white text-neutral-950">
      <div className="flex items-center gap-4 p-4">
        <ChannelAvatar name={channel.name} picture={channel.picture} className="size-16 text-xl" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{channel.username ?? channel.name}</p>
          <p className="text-sm text-neutral-600 tabular-nums">
            {count('planned')} planned · {count('scheduled')} scheduled · {count('published')}{' '}
            published
            {stuck.map((state) => ` · ${count(state)} ${BADGES[state].label.toLowerCase()}`)}
          </p>
        </div>
      </div>
      {posts.length === 0 ? (
        <p className="border-t border-neutral-200 px-4 py-14 text-center text-sm text-neutral-600">
          No posts for this channel yet. Plan one in the calendar and it shows up here.
        </p>
      ) : (
        <ul aria-label="Profile grid, newest first" className="grid grid-cols-3 gap-0.5">
          {posts.map((post) => (
            <Tile key={post.id} post={post} clientId={clientId} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** How the Instagram profile will look once the planned posts are out. Only to look at. */
export function InstagramGridPreview() {
  const { data, error: channelsError } = useChannels();
  const { clients, scopeKey } = useClientScope();
  const [wanted, setWanted] = useState<string | null>(null);
  const channels = (data?.channels ?? []).filter(
    ({ providerIdentifier }) => providerIdentifier === 'instagram'
  );
  const channel = channels.find(({ id }) => id === wanted) ?? channels[0];
  const { data: grid, error, mutate } = useInstagramGrid(channel?.id ?? null);

  if (channelsError && !data) {
    return <p className="text-danger text-sm">Could not load the channels.</p>;
  }
  if (!data) return <p className="text-muted-foreground text-sm">Loading…</p>;
  if (!channel) {
    return (
      <EmptyState
        title="No Instagram channel"
        description="Connect the client’s Instagram first. Then this shows how the profile will look."
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Instagram channel"
          value={channel.id}
          onChange={(event) => setWanted(event.target.value)}
          className={selectClass}
        >
          {channels.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <p className="text-muted-foreground max-w-prose text-sm">
          Only posts made in Podo Social are shown. Newest first, without stories. Tap one to open
          it.
        </p>
      </div>
      {grid ? (
        <InstagramGridView
          grid={grid}
          clientId={clients.some(({ id }) => id === scopeKey) ? scopeKey : null}
        />
      ) : error ? (
        <div role="alert" className="flex items-center gap-2 text-sm">
          <span className="text-danger">Could not load the grid.</span>
          <Button size="sm" variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Loading the grid…</p>
      )}
    </div>
  );
}
