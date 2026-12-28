'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { baseProvider } from '../../../config/channel-traits';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import {
  PICTURE_FORMAT_INFO,
  PICTURE_FORMATS,
  PRODUCT_POST_LIMITS,
  takesFormat,
  type CaptionLanguage,
  type PictureFormat,
} from '../../../config/product-post';
import { PINTEREST_MAX_IMAGES } from '../../../config/channel-options';
import { channelText, type ProductLink } from '../../../lib/product-caption';
import type { AvailableProvider, ChannelItem } from '../../../types/integration';
import { ChannelAvatar } from '../../channels/channel-avatar';
import { errorText } from '../growth-api';
import { Empty, textareaClass } from '../growth-ui';

export type PickedChannels = Record<PictureFormat, string[]>;

export const isUsable = (channel: ChannelItem) =>
  !channel.disabled && !channel.refreshNeeded && !channel.inBetweenSteps;

const isInstagram = (channel: ChannelItem) =>
  baseProvider(channel.providerIdentifier) === 'instagram';

const FORMAT_HINTS: Record<PictureFormat, (products: number) => string> = {
  feed: (products) =>
    products > 1 ? `One carousel with ${products} pictures.` : 'One post with this picture.',
  story: (products) =>
    `${
      products > PRODUCT_POST_LIMITS.stories
        ? `One story each for the first ${PRODUCT_POST_LIMITS.stories} products. `
        : ''
    }A link sticker cannot be added from here; add it in the Instagram app if you need one.`,
  pin: (products) =>
    products > 1
      ? `One pin with ${Math.min(products, PINTEREST_MAX_IMAGES)} pictures. It links to the first product. Pick the board in the draft.`
      : 'One pin that links to the product. Pick the board in the draft.',
};

/** How many drafts a save makes. */
export function draftCount(
  picked: PickedChannels,
  channels: readonly ChannelItem[],
  products: number
): number {
  const feed = channels.filter(({ id }) => picked.feed.includes(id));
  return (
    Number(feed.some(isInstagram)) +
    Number(feed.some((channel) => !isInstagram(channel))) +
    (picked.story.length > 0 ? Math.min(products, PRODUCT_POST_LIMITS.stories) : 0) +
    Number(picked.pin.length > 0)
  );
}

export function ChannelRow({
  format,
  channels,
  picked,
  hint,
  onToggle,
}: {
  format: PictureFormat;
  channels: readonly ChannelItem[];
  picked: readonly string[];
  /** What a post of this format will be, shown once a channel is picked. */
  hint: string;
  onToggle: (id: string) => void;
}) {
  const fitting = channels.filter((channel) => takesFormat(channel.providerIdentifier, format));
  return (
    <fieldset className="border-border min-w-0 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{PICTURE_FORMAT_INFO[format].label}</legend>
      {fitting.length === 0 ? (
        <Empty>
          {format === 'pin' ? 'No Pinterest channel connected.' : 'No channel for this format.'}
        </Empty>
      ) : (
        <div className="flex flex-wrap gap-2">
          {fitting.map((channel) => {
            const isPicked = picked.includes(channel.id);
            const usable = isUsable(channel);
            return (
              <button
                key={channel.id}
                type="button"
                aria-pressed={isPicked}
                disabled={!usable}
                onClick={() => onToggle(channel.id)}
                className={cn(
                  'flex max-w-full items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-sm transition disabled:cursor-not-allowed disabled:opacity-50',
                  isPicked ? 'border-primary bg-primary/10' : 'border-border hover:bg-surface-muted'
                )}
              >
                <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
                <span className="truncate">{channel.name}</span>
                <span className="text-muted-foreground text-xs whitespace-nowrap">
                  {usable ? channel.providerName : 'Reconnect needed'}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {picked.length > 0 && <p className="text-muted-foreground mt-2 text-xs">{hint}</p>}
    </fieldset>
  );
}

function Outcome({ title, text, limit }: { title: string; text: string; limit?: number }) {
  const over = limit !== undefined && text.length > limit;
  return (
    <div className="bg-surface-muted min-w-0 rounded-lg p-3 text-xs">
      <p className="mb-1 font-medium">{title}</p>
      <p className="text-muted-foreground max-h-40 overflow-y-auto break-words whitespace-pre-wrap">
        {text}
      </p>
      {over && (
        <p className="text-warning mt-1">
          {text.length} characters; this channel takes {limit}. Make it shorter.
        </p>
      )}
    </div>
  );
}

/** Step 3: the text, where it goes and when. */
export function SaveStep({
  caption,
  isOwnCaption,
  onCaption,
  onAi,
  captionNotice,
  links,
  language,
  channels,
  providers,
  picked,
  onPicked,
  date,
  onDate,
  products,
}: {
  caption: string;
  /** The person or AI changed it, so the ready text can be brought back. */
  isOwnCaption: boolean;
  onCaption: (caption: string | null) => void;
  /** Left out while no AI key is set up. */
  onAi?: () => Promise<void>;
  captionNotice?: ReactNode;
  links: readonly ProductLink[];
  language: CaptionLanguage;
  channels: readonly ChannelItem[];
  providers: readonly AvailableProvider[];
  picked: PickedChannels;
  onPicked: (picked: PickedChannels) => void;
  date: string;
  onDate: (date: string) => void;
  products: number;
}) {
  const [isWriting, setIsWriting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const formats = PICTURE_FORMATS.filter((format) =>
    channels.some((channel) => takesFormat(channel.providerIdentifier, format))
  );
  const feed = channels.filter(({ id }) => picked.feed.includes(id));
  const others = feed.filter((channel) => !isInstagram(channel));
  const pins = channels.filter(({ id }) => picked.pin.includes(id));
  const limits = others.flatMap(
    ({ providerIdentifier }) =>
      providers.find(({ identifier }) => identifier === providerIdentifier)?.maxLength ?? []
  );
  const names = (list: readonly ChannelItem[]) =>
    [...new Set(list.map((channel) => channel.providerName))].join(', ');

  async function improve() {
    if (!onAi) return;
    setIsWriting(true);
    setAiError(null);
    try {
      await onAi();
    } catch (error) {
      setAiError(errorText(error));
    } finally {
      setIsWriting(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-muted-foreground flex justify-between text-xs">
            <span>Caption</span>
            <span className="tabular-nums">
              {caption.length} / {PRODUCT_POST_LIMITS.caption}
            </span>
          </span>
          <textarea
            className={cn(textareaClass, 'min-h-40')}
            maxLength={PRODUCT_POST_LIMITS.caption}
            value={caption}
            onChange={(event) => onCaption(event.target.value)}
          />
        </label>
        {captionNotice}
        <div className="flex flex-wrap gap-2">
          {onAi && (
            <Button size="sm" variant="ai" disabled={isWriting} onClick={() => void improve()}>
              <Sparkles aria-hidden className="size-4" />
              {isWriting ? 'Writing…' : 'Improve with AI'}
            </Button>
          )}
          {isOwnCaption && (
            <Button size="sm" variant="secondary" onClick={() => onCaption(null)}>
              Back to the ready text
            </Button>
          )}
        </div>
        {aiError && (
          <p role="alert" className="text-danger text-xs">
            {aiError}
          </p>
        )}
        {feed.some(isInstagram) && (
          <Outcome
            title="Instagram"
            text={channelText(caption, links, language, 'bio')}
            limit={PRODUCT_POST_LIMITS.caption}
          />
        )}
        {(others.length > 0 || pins.length > 0) && (
          <Outcome
            title={names([...others, ...pins])}
            text={channelText(caption, links, language, 'link')}
            limit={limits.length > 0 ? Math.min(...limits) : undefined}
          />
        )}
        {feed.some(isInstagram) && others.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Instagram gets a draft of its own: a link in its caption cannot be tapped, and all
            channels of one post share one text.
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {formats.length === 0 ? (
          <Empty>
            This client has no channel for product posts.{' '}
            <Link href={`${SOCIAL_BASE_PATH}/channels`} className="text-primary underline">
              Connect one
            </Link>
            .
          </Empty>
        ) : (
          formats.map((format) => (
            <ChannelRow
              key={format}
              format={format}
              channels={channels}
              picked={picked[format]}
              hint={FORMAT_HINTS[format](products)}
              onToggle={(id) =>
                onPicked({
                  ...picked,
                  [format]: picked[format].includes(id)
                    ? picked[format].filter((other) => other !== id)
                    : [...picked[format], id],
                })
              }
            />
          ))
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
    </div>
  );
}
