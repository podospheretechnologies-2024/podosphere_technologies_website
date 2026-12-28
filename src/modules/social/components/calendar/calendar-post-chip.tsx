'use client';

import { CalendarClock, Copy, Eye, Image as ImageIcon, MessageSquare, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { POST_STATUS, postStatus } from '../../config/post-status';
import { POST_DRAG_TYPE, type DraggedPost } from '../../lib/calendar';
import type { MediaFormat } from '../../types/media';
import type { PostListItem } from '../../types/post';
import { ChannelAvatar } from '../channels/channel-avatar';
import { ProviderMark } from '../channels/provider-mark';

const formatLabel: Partial<Record<MediaFormat, string>> = {
  reel: 'Reel',
  story: 'Story',
};

interface CalendarPostChipProps {
  post: PostListItem;
  onOpen: (post: PostListItem) => void;
  /** Opens a new post filled with this one. Makes a draft, so it does not follow `canManage`. */
  onDuplicate?: (post: PostListItem) => void;
  onDelete?: (post: PostListItem) => void;
  /** Day view uses a roomier card; week/month keep the compact chip. */
  variant?: 'compact' | 'day';
  /** When false, no drag / edit / delete — view only. */
  canManage?: boolean;
}

export function CalendarPostChip({
  post,
  onOpen,
  onDuplicate,
  onDelete,
  variant = 'compact',
  canManage = true,
}: CalendarPostChipProps) {
  const [hover, setHover] = useState(false);
  const movable = canManage && post.state !== 'published';
  const mediaFormat = post.media.find((item) => item.format && item.format !== 'post')?.format;
  const label = formatLabel[mediaFormat ?? 'post'];
  const previewText = post.content.trim() || (label ? label : 'Media only');
  const status = POST_STATUS[postStatus(post)];
  const statusText = `${status.label}${label ? ` · ${label}` : ''}`;
  const isDay = variant === 'day';

  return (
    <div
      className={cn('group relative', isDay && 'max-w-xl')}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {hover && (
        <ChipToolbar
          post={post}
          canManage={canManage}
          onOpen={onOpen}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
        />
      )}

      <button
        type="button"
        draggable={movable}
        onDragStart={(event) => {
          if (!movable) {
            return;
          }
          const payload: DraggedPost = { group: post.group, publishDate: post.publishDate };
          event.dataTransfer.setData(POST_DRAG_TYPE, JSON.stringify(payload));
          event.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => onOpen(post)}
        title={`${statusText} · ${post.channel.name}\n${previewText}`}
        className={cn(
          'bg-surface border-border flex w-full overflow-hidden border text-left shadow-sm transition',
          isDay ? cn('rounded-xl border-l-4', status.side) : 'flex-col rounded-lg',
          hover && 'border-primary ring-primary/30 shadow-md ring-1',
          movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        )}
      >
        {!isDay && <span className={cn('h-1.5 w-full shrink-0', status.fill)} />}
        <span
          className={cn(
            'flex min-w-0 items-start gap-2',
            isDay ? 'px-3 py-2.5' : 'items-center gap-1.5 px-2 py-1.5'
          )}
        >
          <span className="relative shrink-0">
            <ChannelAvatar
              name={post.channel.name}
              picture={post.channel.picture}
              size={isDay ? 'sm' : 'xs'}
            />
            <ProviderMark
              identifier={post.channel.providerIdentifier}
              name={post.channel.providerName}
              size="sm"
              className={cn(
                'ring-surface absolute ring-1',
                isDay ? '-right-0.5 -bottom-0.5 size-3.5' : '-right-1 -bottom-1 size-3'
              )}
            />
          </span>
          <span className="min-w-0 flex-1">
            {isDay ? (
              <>
                <span className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-foreground truncate text-xs font-semibold">
                    {post.channel.name}
                  </span>
                  <span
                    className={cn(
                      'rounded-md px-1.5 py-0.5 text-[10px] font-semibold',
                      status.badge
                    )}
                  >
                    {statusText}
                  </span>
                  <ChipMarks post={post} />
                </span>
                <span className="text-muted-foreground line-clamp-2 text-xs leading-snug">
                  {previewText}
                </span>
              </>
            ) : (
              <>
                <span className="text-foreground block truncate text-[11px] leading-tight font-medium">
                  {previewText}
                </span>
                <span className="text-muted-foreground flex items-center gap-1.5 text-[10px] leading-tight">
                  <span className="truncate">{statusText}</span>
                  <ChipMarks post={post} />
                </span>
              </>
            )}
          </span>
        </span>
      </button>

      {hover && (
        <div className="border-border bg-surface text-muted-foreground pointer-events-none absolute top-full right-0 z-20 mt-1 max-w-[220px] rounded-md border px-2 py-1 text-[10px] shadow-lg">
          <p className="text-foreground font-medium">
            {statusText} · {post.channel.name}
          </p>
          <p className="mt-0.5 line-clamp-2">
            {post.state === 'error' && post.error ? (
              <span className="text-danger font-medium">{post.error}</span>
            ) : (
              previewText
            )}
          </p>
        </div>
      )}
    </div>
  );
}

/** How many notes the client left, and how many images or videos the post has. */
function ChipMarks({ post }: { post: PostListItem }) {
  const notes = post.clientNotes.length;
  const media = post.media.length;
  return (
    <>
      {notes > 0 && (
        <span
          className="text-warning flex shrink-0 items-center gap-0.5 text-[10px] font-semibold"
          title={`${notes} client note${notes === 1 ? '' : 's'}`}
        >
          <MessageSquare aria-hidden className="size-3" />
          {notes}
          <span className="sr-only"> client {notes === 1 ? 'note' : 'notes'}</span>
        </span>
      )}
      {media > 0 && (
        <span
          className="text-muted-foreground flex shrink-0 items-center gap-0.5 text-[10px]"
          title={`${media} image${media === 1 ? '' : 's'} or video${media === 1 ? '' : 's'}`}
        >
          <ImageIcon aria-hidden className="size-3" />
          {media}
          <span className="sr-only"> media</span>
        </span>
      )}
    </>
  );
}

export function ChipToolbar({
  post,
  canManage,
  onOpen,
  onDuplicate,
  onDelete,
}: Pick<CalendarPostChipProps, 'post' | 'canManage' | 'onOpen' | 'onDuplicate' | 'onDelete'>) {
  return (
    <div className="border-border bg-surface absolute -top-9 left-1/2 z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border px-1 py-1 shadow-xl">
      <ChipAction
        label={canManage && post.state !== 'published' ? 'Edit' : 'View'}
        onClick={() => onOpen(post)}
        icon={<CalendarClock className="size-3.5" />}
      />
      <ChipAction
        label="Preview"
        onClick={() => {
          if (post.releaseUrl) {
            window.open(post.releaseUrl, '_blank', 'noopener,noreferrer');
          } else {
            onOpen(post);
          }
        }}
        icon={<Eye className="size-3.5" />}
      />
      {onDuplicate ? (
        <ChipAction
          label="Duplicate"
          onClick={() => onDuplicate(post)}
          icon={<Copy className="size-3.5" />}
        />
      ) : null}
      {canManage && onDelete ? (
        <>
          <span aria-hidden className="bg-border mx-0.5 h-4 w-px" />
          <ChipAction
            label="Delete"
            onClick={() => onDelete(post)}
            icon={<Trash2 className="size-3.5" />}
            danger
          />
        </>
      ) : null}
    </div>
  );
}

function ChipAction({
  label,
  icon,
  onClick,
  danger,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={cn(
        'rounded-md p-1.5 transition',
        danger ? 'text-danger hover:bg-danger/15' : 'text-primary hover:bg-primary/15'
      )}
    >
      {icon}
    </button>
  );
}
