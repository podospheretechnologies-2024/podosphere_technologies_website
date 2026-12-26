import { ImageIcon, Video } from 'lucide-react';
import { channelNames, formatDayTime } from '../../../lib/portal-calendar';
import type { PortalPostItem } from '../../../types/portal-content';
import { ChannelMarks } from './channel-marks';

/** One post on one line, for lists: picture, start of the text, time and channels. */
export function PostRow({ item, timeZone }: { item: PortalPostItem; timeZone: string }) {
  const first = item.media[0];
  const Placeholder = first?.type === 'video' ? Video : ImageIcon;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3 text-left">
      <span className="bg-surface-muted text-muted-foreground flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg">
        {first?.type === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={first.url} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <Placeholder aria-hidden className="size-4" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {item.text || 'Post without text'}
        </span>
        <span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="tabular-nums">{formatDayTime(timeZone, item.date)}</span>
          <ChannelMarks channels={item.channels} />
          <span className="sr-only">{channelNames(item.channels)}</span>
        </span>
      </span>
    </span>
  );
}
