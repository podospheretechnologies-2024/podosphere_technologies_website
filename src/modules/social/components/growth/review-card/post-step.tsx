'use client';

import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { PICTURE_FORMATS, takesFormat, type PictureFormat } from '../../../config/product-post';
import { REVIEW_LIMITS } from '../../../config/review-card';
import type { AvailableProvider, ChannelItem } from '../../../types/integration';
import { Empty, textareaClass } from '../growth-ui';
import { ChannelRow, type PickedChannels } from '../product-post/save-step';

const HINTS: Record<PictureFormat, string> = {
  feed: 'One post with this picture and the caption.',
  story: 'One story. It shows no caption.',
  pin: 'One pin. It links to the online store when one is connected. Pick the board in the draft.',
};

/** How many drafts a save makes: one per format. */
export const reviewDraftCount = (picked: PickedChannels) =>
  PICTURE_FORMATS.filter((format) => picked[format].length > 0).length;

/** Channels whose limit the caption breaks, in words, or null. */
function captionLimit(
  caption: string,
  picked: PickedChannels,
  channels: readonly ChannelItem[],
  providers: readonly AvailableProvider[]
): string | null {
  const ids = [...picked.feed, ...picked.pin];
  const tight = providers
    .filter(
      ({ identifier, maxLength }) =>
        caption.length > maxLength &&
        channels.some(
          (channel) => ids.includes(channel.id) && channel.providerIdentifier === identifier
        )
    )
    .map(({ name, maxLength }) => `${name} takes ${maxLength}`);
  return tight.length > 0 ? `${caption.length} characters: ${tight.join(', ')}.` : null;
}

/** Step 4: the text next to the picture, where it goes and when. */
export function PostStep({
  caption,
  isOwnCaption,
  onCaption,
  channels,
  providers,
  picked,
  onPicked,
  date,
  onDate,
}: {
  caption: string;
  isOwnCaption: boolean;
  /** Null brings the ready text back. */
  onCaption: (caption: string | null) => void;
  channels: readonly ChannelItem[];
  providers: readonly AvailableProvider[];
  picked: PickedChannels;
  onPicked: (picked: PickedChannels) => void;
  date: string;
  onDate: (date: string) => void;
}) {
  const formats = PICTURE_FORMATS.filter((format) =>
    channels.some((channel) => takesFormat(channel.providerIdentifier, format))
  );
  const limit = captionLimit(caption, picked, channels, providers);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-muted-foreground flex justify-between text-xs">
            <span>Caption</span>
            <span className="tabular-nums">
              {caption.length} / {REVIEW_LIMITS.caption}
            </span>
          </span>
          <textarea
            className={cn(textareaClass, 'min-h-32')}
            maxLength={REVIEW_LIMITS.caption}
            value={caption}
            onChange={(event) => onCaption(event.target.value)}
          />
        </label>
        {limit && <p className="text-warning text-xs">{limit} Make it shorter.</p>}
        {isOwnCaption && (
          <div>
            <Button size="sm" variant="secondary" onClick={() => onCaption(null)}>
              Back to the ready text
            </Button>
          </div>
        )}
        <label className="text-muted-foreground flex flex-col gap-1 text-xs">
          Planned for (optional)
          <Input
            type="datetime-local"
            value={date}
            onChange={(event) => onDate(event.target.value)}
          />
          <span>Left empty, each draft gets the next free posting time of its channels.</span>
        </label>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {formats.length === 0 && (
          <Empty>
            This client has no channel for these pictures.{' '}
            <Link href={`${SOCIAL_BASE_PATH}/channels`} className="text-primary underline">
              Connect one
            </Link>
            .
          </Empty>
        )}
        {formats.map((format) => (
          <ChannelRow
            key={format}
            format={format}
            channels={channels}
            picked={picked[format]}
            hint={HINTS[format]}
            onToggle={(id) =>
              onPicked({
                ...picked,
                [format]: picked[format].includes(id)
                  ? picked[format].filter((other) => other !== id)
                  : [...picked[format], id],
              })
            }
          />
        ))}
      </div>
    </div>
  );
}
