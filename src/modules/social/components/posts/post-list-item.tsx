'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { POST_STATUS, postStatus } from '../../config/post-status';
import { lastChangeRequest, noteWithSlide } from '../../lib/client-notes';
import type { approvalButtons } from '../../lib/post-rights';
import { approveConfirmText, formatPostDate } from '../../lib/posts.client';
import type { PostListItem as PostListItemData } from '../../types/post';
import { ChannelAvatar } from '../channels/channel-avatar';
import { TagChip } from '../settings/tag-chip';
import { ClientNotesList } from './client-notes-list';
import { PostChanges } from './post-changes';

interface PostListItemProps {
  post: PostListItemData;
  busy: boolean;
  onEdit?: (group: string) => void;
  onDelete?: (post: PostListItemData) => void;
  onRetry?: (post: PostListItemData) => void;
  onDuplicate?: (group: string) => void;
  /** Tick box for "Send to client"; left out when this post cannot be picked. */
  pick?: { checked: boolean; onChange: () => void };
  /** Review buttons this user may press on this post. */
  approval: ReturnType<typeof approvalButtons>;
  onApprovalAction: (
    post: PostListItemData,
    action: 'submit_internal' | 'submit_client' | 'approve' | 'reject'
  ) => void;
}

export function PostListItem({
  post,
  busy,
  onEdit,
  onDelete,
  onRetry,
  onDuplicate,
  pick,
  approval: buttons,
  onApprovalAction,
}: PostListItemProps) {
  const status = POST_STATUS[postStatus(post)];
  const extras = [
    post.media.length > 0 && `${post.media.length} media`,
    post.commentsCount > 0 && `${post.commentsCount} comment${post.commentsCount === 1 ? '' : 's'}`,
  ].filter(Boolean);

  const [approveText, setApproveText] = useState<string | null>(null);
  const changeRequest =
    post.state === 'draft' && post.approvalStep !== 'REJECTED'
      ? lastChangeRequest(post.clientNotes)
      : null;
  return (
    <li className="border-border bg-surface @container rounded-xl border p-4">
      <div className="flex flex-wrap gap-3 @xl:flex-nowrap @xl:gap-4">
        {pick && (
          <input
            type="checkbox"
            checked={pick.checked}
            disabled={busy}
            onChange={pick.onChange}
            aria-label={`Pick this post of ${post.channel.name} to send to the client`}
            className="accent-primary mt-2.5 size-4 shrink-0"
          />
        )}
        <div className="hidden shrink-0 @xs:block">
          <ChannelAvatar name={post.channel.name} picture={post.channel.picture} />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="font-medium">{post.channel.name}</span>
            <span className="text-muted-foreground">{post.channel.providerName}</span>
            <span className="text-muted-foreground">·</span>
            <time dateTime={post.publishDate} className="text-muted-foreground">
              {formatPostDate(post.publishDate)}
            </time>
            <span className={cn('rounded-md px-2 py-0.5 font-medium', status.badge)}>
              {status.label}
            </span>
          </div>
          <p className="line-clamp-2 text-sm break-words whitespace-pre-line">
            {post.content || <span className="text-muted-foreground italic">Media only</span>}
          </p>
          {post.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {post.tags.map((tag) => (
                <TagChip key={tag.id} tag={tag} />
              ))}
            </div>
          )}
          {extras.length > 0 && (
            <p className="text-muted-foreground text-xs">{extras.join(' · ')}</p>
          )}
          {post.mediaBrief && (
            <p className="text-muted-foreground text-xs break-words">
              {post.media.length === 0 ? 'Needs an image or video' : 'Media brief'}:{' '}
              {post.mediaBrief}
            </p>
          )}
          {post.error && <p className="text-danger text-xs">{post.error}</p>}
          {changeRequest && (
            <p className="text-xs break-words">
              <span className="font-medium">New version.</span> The client had asked for:{' '}
              {noteWithSlide(changeRequest.text, changeRequest.slide)}
            </p>
          )}
          {changeRequest && <PostChanges group={post.group} />}
          <ClientNotesList notes={post.clientNotes} />
          {post.clientNotes.length > 0 && post.customerId && (
            <Link
              href={`/dashboard/social/client-chat?chat=${post.customerId}&post=${post.group}`}
              className="text-primary mr-3 text-xs font-medium hover:underline"
            >
              Answer in Chat
            </Link>
          )}
          {post.releaseUrl && (
            <a
              href={post.releaseUrl}
              target="_blank"
              rel="noreferrer"
              className="text-primary text-xs font-medium hover:underline"
            >
              View published post
            </a>
          )}
          {(buttons.sendInternal || buttons.sendClient || buttons.approve || buttons.reject) && (
            <div className="flex flex-wrap gap-1 pt-1">
              {buttons.sendInternal && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-auto min-h-8 py-1"
                  disabled={busy}
                  onClick={() => onApprovalAction(post, 'submit_internal')}
                >
                  Send for internal review
                </Button>
              )}
              {buttons.sendClient && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-auto min-h-8 py-1"
                  disabled={busy}
                  onClick={() => onApprovalAction(post, 'submit_client')}
                >
                  Send to client
                </Button>
              )}
              {buttons.approve && (
                <Button
                  size="sm"
                  className="h-auto min-h-8 py-1"
                  disabled={busy || approveText !== null}
                  onClick={() => setApproveText(approveConfirmText(post))}
                >
                  {post.clientApproval ? 'Approve and send to client' : 'Approve and schedule'}
                </Button>
              )}
              {buttons.reject && (
                <Button
                  variant="danger-ghost"
                  size="sm"
                  className="h-auto min-h-8 py-1"
                  disabled={busy}
                  onClick={() => onApprovalAction(post, 'reject')}
                >
                  Reject
                </Button>
              )}
            </div>
          )}
          {approveText && buttons.approve && (
            <div role="status" className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span>{approveText}</span>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setApproveText(null);
                  onApprovalAction(post, 'approve');
                }}
              >
                Yes, approve
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setApproveText(null)}
              >
                Cancel
              </Button>
            </div>
          )}
        </div>
        {(onEdit || onDelete || onDuplicate) && (
          <div className="flex basis-full flex-wrap justify-end gap-1 @xl:shrink-0 @xl:basis-auto @xl:flex-nowrap @xl:items-start">
            {onRetry && post.state === 'error' && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => onRetry(post)}>
                Try again
              </Button>
            )}
            {onEdit && post.state !== 'published' && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => onEdit(post.group)}>
                Edit
              </Button>
            )}
            {onDuplicate && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => onDuplicate(post.group)}
              >
                Duplicate
              </Button>
            )}
            {onDelete && (
              <Button
                variant="danger-ghost"
                size="sm"
                disabled={busy}
                onClick={() => onDelete(post)}
                aria-label={`Delete post for ${post.channel.name}`}
              >
                Delete
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
