import { cn } from '@/shared/lib/cn';
import { channelNames, formatDayTime, formatTime } from '../../../lib/portal-calendar';
import { PORTAL_POST_STATE_LABEL, WORKING_ON_CHANGE } from '../../../config/portal-post-states';
import type { PortalPostItem } from '../../../types/portal-content';
import { ChannelMarks } from './channel-marks';
import { PostStateMark, stateBorder } from './post-state-mark';

interface PostChipProps {
  item: PortalPostItem;
  timeZone: string;
  /** Room for more of the text: the phone list. */
  roomy?: boolean;
  onOpen: (item: PortalPostItem) => void;
}

export function PostChip({ item, timeZone, roomy = false, onOpen }: PostChipProps) {
  const text = item.working ? WORKING_ON_CHANGE : item.text || 'Post without text';
  const label = [
    PORTAL_POST_STATE_LABEL[item.state],
    formatDayTime(timeZone, item.date),
    channelNames(item.channels),
    text.slice(0, 120),
  ].join(', ');

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={label}
      aria-haspopup="dialog"
      className={cn(
        'border-border bg-surface text-foreground hover:bg-surface-muted focus-visible:outline-primary block w-full min-w-0 rounded-lg border border-l-4 text-left transition focus-visible:outline-2',
        stateBorder(item.state),
        roomy ? 'space-y-1.5 px-3 py-2.5' : 'space-y-1 px-1.5 py-1.5'
      )}
    >
      <span className="flex flex-wrap items-center justify-between gap-1">
        <span
          className={cn(
            'font-semibold whitespace-nowrap tabular-nums',
            roomy ? 'text-sm' : 'text-xs'
          )}
        >
          {formatTime(timeZone, item.date)}
        </span>
        <ChannelMarks channels={item.channels} />
      </span>
      <span
        className={cn(
          'text-muted-foreground',
          roomy ? 'line-clamp-2 text-sm' : 'line-clamp-1 text-xs max-lg:hidden'
        )}
      >
        {text}
      </span>
      <PostStateMark state={item.state} className="text-xs" />
    </button>
  );
}
