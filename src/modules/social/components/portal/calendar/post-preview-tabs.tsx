'use client';

import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { baseProvider } from '../../../config/channel-traits';
import { channelNames, providerLabel } from '../../../lib/portal-calendar';
import type {
  PortalPostChannel,
  PortalPostContent,
  PortalPostItem,
} from '../../../types/portal-content';
import { ProviderMark } from '../../channels/provider-mark';
import {
  ChannelPostFrame,
  mediaFormat,
  PlainPostFrame,
  type FrameChannel,
  type FrameContent,
} from '../../posts/post-frames';

function frameContent({ text, media }: PortalPostContent, key: string): FrameContent {
  return {
    key,
    content: text,
    media: media.map((item, index) => ({ ...item, id: `${index}-${item.url}` })),
  };
}

function frameChannel(channel: PortalPostChannel): FrameChannel {
  return {
    name: channel.name,
    username: channel.username,
    picture: channel.picture,
    providerIdentifier: channel.provider,
    providerName: providerLabel(channel.provider),
  };
}

/** The post as it will look, one channel at a time, plus what the frame cuts off. */
export function PostPreviewTabs({ item }: { item: PortalPostItem }) {
  const [index, setIndex] = useState(0);
  const channel = item.channels[index] ?? item.channels[0]!;
  const main = frameContent(channel, 'main');
  const comments = channel.comments.map((comment, at) => frameContent(comment, `comment-${at}`));
  // Of a post found on the platform we only have a small picture, not what it really looks like.
  const Frame = item.group ? ChannelPostFrame : PlainPostFrame;
  const vertical =
    ['instagram', 'facebook', 'linkedin'].includes(baseProvider(channel.provider)) &&
    ['reel', 'story'].includes(mediaFormat(main.media));
  const files = item.group ? [channel, ...channel.comments].flatMap((part) => part.media) : [];

  return (
    <div className="min-w-0 space-y-3">
      {item.channels.length > 1 && (
        <div role="group" aria-label="Preview on" className="flex flex-wrap gap-1.5">
          {item.channels.map((entry, at) => (
            <button
              key={`${entry.provider}-${at}`}
              type="button"
              onClick={() => setIndex(at)}
              aria-pressed={at === index}
              className={cn(
                'flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition',
                at === index
                  ? 'border-primary bg-primary/15 text-foreground'
                  : 'border-border text-muted-foreground hover:bg-surface-muted'
              )}
            >
              <ProviderMark
                identifier={entry.provider}
                name={providerLabel(entry.provider)}
                size="sm"
                className="size-4"
              />
              <span className="truncate">
                {item.channels.filter((other) => other.provider === entry.provider).length > 1
                  ? entry.name
                  : channelNames([entry])}
              </span>
            </button>
          ))}
        </div>
      )}

      <Frame
        key={index}
        channel={frameChannel(channel)}
        main={main}
        comments={vertical ? [] : comments}
        plain
      />

      {channel.details && (
        <dl className="border-border grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl border p-3 text-xs">
          {channel.details.map(({ label, value }) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {vertical && (channel.text || comments.length > 0) && (
        <div className="border-border space-y-2 rounded-xl border p-3 text-sm">
          <p className="text-muted-foreground text-xs font-medium">Text</p>
          {[channel, ...channel.comments].map(
            (part, at) =>
              part.text && (
                <p key={at} className="break-words whitespace-pre-wrap">
                  {part.text}
                </p>
              )
          )}
        </div>
      )}

      {files.length > 0 && (
        <p className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {files.map((file, at) => (
            <a
              key={`${file.url}-${at}`}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground inline-flex min-h-6 items-center underline underline-offset-2"
            >
              Open {file.type}
              {files.length > 1 ? ` ${at + 1}` : ''} in full
            </a>
          ))}
        </p>
      )}
    </div>
  );
}
