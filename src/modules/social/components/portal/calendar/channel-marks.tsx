import { providerLabel } from '../../../lib/portal-calendar';
import type { PortalPostChannel } from '../../../types/portal-content';
import { ProviderMark } from '../../channels/provider-mark';

const MAX_MARKS = 3;

/** Small platform icons. Decorative: whoever shows them also names the channels. */
export function ChannelMarks({ channels }: { channels: PortalPostChannel[] }) {
  const more = channels.length - MAX_MARKS;
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-0.5">
      {channels.slice(0, MAX_MARKS).map((channel, index) => (
        <ProviderMark
          key={`${channel.provider}-${index}`}
          identifier={channel.provider}
          name={providerLabel(channel.provider)}
          size="sm"
          className="size-4! rounded!"
        />
      ))}
      {more > 0 && <span className="text-muted-foreground text-[10px]">+{more}</span>}
    </span>
  );
}
