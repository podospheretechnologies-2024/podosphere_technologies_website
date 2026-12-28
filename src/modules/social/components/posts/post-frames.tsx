'use client';

import { Globe, Heart, MessageCircle, Repeat2, Send, ThumbsUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { ChannelOptions } from '../../config/channel-options';
import { baseProvider } from '../../config/channel-traits';
import type { MediaFormat } from '../../config/media';
import { withPostFormat } from '../../lib/post-media';
import type { MediaItem } from '../../types/media';
import type { PostMedia } from '../../types/post';
import { ChannelAvatar } from '../channels/channel-avatar';
import { ProviderMark } from '../channels/provider-mark';
import { InstagramFrame } from '../media/instagram-frames';

/** The account a post goes out on. */
export interface FrameChannel {
  name: string;
  username: string | null;
  picture: string | null;
  providerIdentifier: string;
  providerName: string;
}

export interface FrameContent {
  key: string;
  content: string;
  media: PostMedia[];
}

interface PostFrameProps {
  channel: FrameChannel;
  main: FrameContent;
  /** Follow-up posts of a thread. */
  comments: FrameContent[];
  /** The post's extra fields for this channel, where they change how it looks. */
  options?: ChannelOptions;
  /**
   * Leaves out everything that is only there to look real: like and follower counts, times, made-up
   * handles. Clients approve what they see, so their portal shows nothing we made up.
   */
  plain?: boolean;
}

const FRAMES: Record<string, (props: PostFrameProps) => ReactNode> = {
  instagram: InstagramPreview,
  facebook: FacebookPreview,
  linkedin: LinkedInPreview,
};

export function hasPostFrame(provider: string): boolean {
  return baseProvider(provider) in FRAMES;
}

/** The post as it looks on its channel; other channels get a simple frame. */
export function ChannelPostFrame(props: PostFrameProps) {
  const Frame = FRAMES[baseProvider(props.channel.providerIdentifier)] ?? PlainPostFrame;
  return <Frame {...props} />;
}

/** Several files are a carousel, so every slide shows even when the first one is a reel. */
export function mediaFormat(media: PostMedia[]): MediaFormat {
  return withPostFormat(media)[0]?.format ?? 'post';
}

function toFrameMedia(media: PostMedia, format: MediaFormat): MediaItem {
  return {
    id: media.id,
    name: media.alt ?? 'media',
    url: media.url,
    type: media.type,
    format,
    mimeType: null,
    fileSize: 0,
    width: null,
    height: null,
    thumbnail: null,
    alt: media.alt,
    captionIdeas: null,
    variantUrl: null,
    variantKey: null,
    customerId: null,
    aiGenerated: false,
    createdAt: new Date().toISOString(),
  };
}

function InstagramPreview({ channel, main, comments, options, plain }: PostFrameProps) {
  const format = mediaFormat(main.media);
  const accountName = channel.username ?? channel.name;

  if (main.media.length === 0) {
    if (plain) {
      return <PlainPostFrame channel={channel} main={main} comments={comments} />;
    }
    return (
      <div className="border-border bg-surface-muted/40 text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
        Add a Post, Reel or Story media to preview Instagram
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-sm space-y-3">
      <InstagramFrame
        key={`frame-${format}-${main.media.map((entry) => entry.id).join('-')}`}
        media={toFrameMedia(main.media[0], format)}
        gallery={
          format === 'post' && main.media.length > 1
            ? main.media.map((entry) => toFrameMedia(entry, format))
            : undefined
        }
        accountName={accountName}
        picture={channel.picture}
        options={options?.instagram}
        plain={plain}
        active
        controls
        caption={main.content}
      />
      {format === 'post' && comments.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white px-3 py-2 text-[13px] text-neutral-900">
          {comments.map((comment) => (
            <p key={comment.key} className="py-1 break-words whitespace-pre-wrap">
              <span className="font-semibold">{accountName}</span> {comment.content.trim() || '…'}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function FacebookPreview({ channel, main, comments, plain }: PostFrameProps) {
  const format = mediaFormat(main.media);

  if (format === 'story' && main.media[0]) {
    return <VerticalStoryFrame channel={channel} media={main.media[0]} plain={plain} />;
  }

  if (format === 'reel' && main.media[0]) {
    return (
      <VerticalReelFrame
        channel={channel}
        media={main.media[0]}
        caption={main.content}
        plain={plain}
      />
    );
  }

  return <FacebookFeedPreview channel={channel} main={main} comments={comments} plain={plain} />;
}

function VerticalStoryFrame({
  channel,
  media,
  plain,
}: {
  channel: FrameChannel;
  media: PostMedia;
  plain?: boolean;
}) {
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-sm overflow-hidden rounded-xl bg-neutral-900 text-white">
      <VerticalMedia media={media} />
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />
      <div className="absolute inset-x-2 top-2 h-0.5 overflow-hidden rounded-full bg-white/35">
        <div className="h-full w-1/3 rounded-full bg-white" />
      </div>
      <div className="absolute inset-x-3 top-5 flex items-center gap-2">
        <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
        <span className="truncate text-[13px] font-semibold">{channel.name}</span>
        {!plain && <span className="text-[13px] text-white/70">now</span>}
      </div>
    </div>
  );
}

function VerticalMedia({ media }: { media: PostMedia }) {
  const className = 'absolute inset-0 h-full w-full object-cover';
  if (media.type === 'video') {
    return <video src={media.url} className={className} muted loop autoPlay playsInline />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={media.url} alt={media.alt ?? ''} className={className} />;
}

function VerticalReelFrame({
  channel,
  media,
  caption,
  plain,
}: {
  channel: FrameChannel;
  media: PostMedia;
  caption: string;
  plain?: boolean;
}) {
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-sm overflow-hidden rounded-xl bg-black text-white">
      <VerticalMedia media={media} />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/80 to-transparent" />
      <div className="absolute right-3 bottom-20 flex flex-col items-center gap-4">
        <ThumbsUp className="size-6" />
        <MessageCircle className="size-6" />
        <Send className="size-6" />
      </div>
      <div className="absolute right-14 bottom-6 left-3 space-y-2">
        <div className="flex items-center gap-2">
          <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
          <span className="truncate text-sm font-semibold">{channel.name}</span>
        </div>
        <p className="line-clamp-3 text-sm whitespace-pre-wrap">
          {caption || (plain ? '' : 'Reel')}
        </p>
        <p className="text-xs text-white/70">Reels</p>
      </div>
    </div>
  );
}

function FacebookFeedPreview({ channel, main, comments, plain }: PostFrameProps) {
  return (
    <article className="border-border bg-surface overflow-hidden rounded-xl border">
      <div className="p-4">
        <header className="mb-3 flex items-center gap-3">
          <div className="relative shrink-0">
            <ChannelAvatar name={channel.name} picture={channel.picture} size="md" />
            <ProviderMark
              identifier={channel.providerIdentifier}
              name={channel.providerName}
              size="sm"
              className="ring-surface absolute -right-1 -bottom-1 size-4 ring-2"
            />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">{channel.name}</p>
            <p className="text-muted-foreground flex items-center gap-1 text-xs">
              {plain ? channel.providerName : 'Just now'} · <Globe className="size-3" />
            </p>
          </div>
        </header>

        {main.content.trim() && (
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
            <MentionText text={main.content} />
          </p>
        )}

        {main.media.length > 0 && (
          <div className="mt-3 overflow-hidden rounded-lg">
            <MediaGrid media={main.media} plain={plain} />
          </div>
        )}

        {!plain && (
          <div className="text-muted-foreground mt-3 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1">
              <span className="flex size-4 items-center justify-center rounded-full bg-[#1877f2] text-white">
                <ThumbsUp className="size-2.5 fill-current" />
              </span>
              88
            </span>
            <span>
              {comments.length} comment{comments.length === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>

      <div className="border-border text-muted-foreground grid grid-cols-3 border-t text-xs font-medium">
        <PreviewAction icon={<ThumbsUp className="size-4" />} label="Like" />
        <PreviewAction icon={<MessageCircle className="size-4" />} label="Comment" />
        <PreviewAction icon={<ShareIcon />} label="Share" />
      </div>

      {comments.length > 0 && (
        <div className="border-border space-y-3 border-t p-4">
          {comments.map((comment) => (
            <div key={comment.key} className="flex gap-2.5">
              <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
              <div className="bg-surface-muted min-w-0 flex-1 rounded-2xl px-3 py-2">
                <p className="text-sm font-semibold">{channel.name}</p>
                <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                  {comment.content.trim() ? (
                    <MentionText text={comment.content} />
                  ) : (
                    <span className="text-muted-foreground italic">Empty comment</span>
                  )}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function LinkedInPreview({ channel, main, comments, plain }: PostFrameProps) {
  const format = mediaFormat(main.media);
  const commentCount = comments.filter((item) => item.content.trim() || item.media.length).length;

  if (format === 'story' && main.media[0]) {
    return <VerticalStoryFrame channel={channel} media={main.media[0]} plain={plain} />;
  }

  if (format === 'reel' && main.media[0]) {
    return (
      <VerticalReelFrame
        channel={channel}
        media={main.media[0]}
        caption={main.content}
        plain={plain}
      />
    );
  }

  return (
    <article className="border-border bg-surface overflow-hidden rounded-xl border">
      <div className="p-4">
        <header className="mb-3 flex items-start gap-3">
          <div className="relative shrink-0">
            <ChannelAvatar name={channel.name} picture={channel.picture} size="md" />
            <ProviderMark
              identifier={channel.providerIdentifier}
              name={channel.providerName}
              size="sm"
              className="ring-surface absolute -right-1 -bottom-1 size-4 ring-2"
            />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">{channel.name}</p>
            {!plain && <p className="text-muted-foreground text-xs">2,871 followers</p>}
            <p className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
              {plain ? channel.providerName : '30m'} · <Globe className="size-3" />
            </p>
          </div>
        </header>

        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
          <MentionText text={main.content} />
        </p>

        {main.media.length > 0 && (
          <div className="mt-3 overflow-hidden rounded-lg">
            <MediaGrid media={main.media} plain={plain} />
          </div>
        )}

        {!plain && (
          <div className="text-muted-foreground mt-3 flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5">
              <span className="flex -space-x-1">
                <span className="flex size-4 items-center justify-center rounded-full bg-[#378fe9] text-white">
                  <ThumbsUp className="size-2.5 fill-current" />
                </span>
                <span className="flex size-4 items-center justify-center rounded-full bg-[#df704d] text-white">
                  <Heart className="size-2.5 fill-current" />
                </span>
              </span>
              <span>88</span>
            </div>
            <span>
              {commentCount} comment{commentCount === 1 ? '' : 's'} · 0 reposts
            </span>
          </div>
        )}
      </div>

      <div className="border-border text-muted-foreground grid grid-cols-4 border-t text-xs font-medium">
        <PreviewAction icon={<ThumbsUp className="size-4" />} label="Like" />
        <PreviewAction icon={<MessageCircle className="size-4" />} label="Comments" />
        <PreviewAction icon={<Repeat2 className="size-4" />} label="Repost" />
        <PreviewAction icon={<Send className="size-4" />} label="Send" />
      </div>

      {comments.length > 0 && (
        <div className="border-border space-y-4 border-t p-4">
          {comments.map((comment) => (
            <div key={comment.key} className="flex gap-2.5">
              <ChannelAvatar name={channel.name} picture={channel.picture} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="bg-surface-muted rounded-xl px-3 py-2">
                  <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold">{channel.name}</p>
                    {!plain && <span className="text-muted-foreground text-[11px]">· Founder</span>}
                  </div>
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                    {comment.content.trim() ? (
                      <MentionText text={comment.content} />
                    ) : (
                      <span className="text-muted-foreground italic">Empty comment</span>
                    )}
                  </p>
                </div>
                <div className="text-muted-foreground mt-1 flex gap-3 px-1 text-xs font-medium">
                  <span>Like</span>
                  <span>Reply</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function PreviewAction({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="hover:bg-surface-muted flex items-center justify-center gap-1.5 py-3 transition">
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </div>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

export function MentionText({ text }: { text: string }) {
  const parts = text.split(/(@[\w.]+)/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith('@') ? (
          <span key={`${part}-${index}`} className="text-[#378fe9]">
            {part}
          </span>
        ) : (
          <span key={`${part}-${index}`}>{part}</span>
        )
      )}
    </>
  );
}

function MediaGrid({ media, plain }: { media: PostMedia[]; plain?: boolean }) {
  if (media.length === 1) return <PreviewMedia media={media[0]} tall plain={plain} />;
  return (
    <div className="grid grid-cols-2 gap-1">
      {media.map((item) => (
        <PreviewMedia key={item.id} media={item} plain={plain} />
      ))}
    </div>
  );
}

export function PreviewMedia({
  media,
  tall,
  plain,
}: {
  media: PostMedia;
  tall?: boolean;
  plain?: boolean;
}) {
  // Links to pictures on the platforms expire.
  const [broken, setBroken] = useState(false);
  if (broken) return null;

  const className = cn(
    'w-full rounded-lg',
    tall && plain && 'bg-surface-muted max-h-96 object-contain',
    tall && !plain && 'aspect-square max-h-72 object-cover',
    !tall && 'h-28 object-cover'
  );
  if (media.type === 'video') {
    return (
      <video
        src={media.url}
        className={className}
        muted={!plain}
        controls={plain}
        playsInline
        preload="metadata"
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={media.url}
      alt={media.alt ?? ''}
      onError={() => setBroken(true)}
      className={className}
    />
  );
}

/** For channels without a frame of their own: the account, the files and the text. */
export function PlainPostFrame({ channel, main, comments }: PostFrameProps) {
  return (
    <article className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <header className="flex items-center gap-3">
        <div className="relative shrink-0">
          <ChannelAvatar name={channel.name} picture={channel.picture} size="md" />
          <ProviderMark
            identifier={channel.providerIdentifier}
            name={channel.providerName}
            size="sm"
            className="ring-surface absolute -right-1 -bottom-1 size-4 ring-2"
          />
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold">{channel.name}</p>
          <p className="text-muted-foreground text-xs">{channel.providerName}</p>
        </div>
      </header>
      {main.media.length > 0 && <MediaGrid media={main.media} plain />}
      {main.content.trim() && (
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
          <MentionText text={main.content} />
        </p>
      )}
      {comments.map((comment) => (
        <div key={comment.key} className="border-border space-y-2 border-t pt-3">
          {comment.media.length > 0 && <MediaGrid media={comment.media} plain />}
          {comment.content.trim() && (
            <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
              <MentionText text={comment.content} />
            </p>
          )}
        </div>
      ))}
    </article>
  );
}
