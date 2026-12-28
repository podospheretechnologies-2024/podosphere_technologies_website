'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { cn } from '@/shared/lib/cn';
import {
  POST_LIST_FILTER_LABELS,
  POST_LIST_FILTER_VALUES,
  type PostListFilter,
} from '../../config/posts';
import { usePostRights } from '../../hooks/use-client-rights';
import { usePostsList } from '../../hooks/use-posts';
import { approvalButtons, canChangePost } from '../../lib/post-rights';
import {
  deletePostGroup,
  deletePostQuestion,
  fetchPostGroup,
  formatPostDate,
  postApprovalAction,
  retryFailedPosts,
  revalidatePosts,
  type ApprovalAction,
} from '../../lib/posts.client';
import type { PostListItem as PostListItemData } from '../../types/post';
import { PostListItem } from './post-list-item';
import { SendToClientBar } from './send-to-client';

interface PostsListProps {
  /** Show only this channel's posts. */
  channel?: { id: string; name: string } | null;
  onShowAllChannels?: () => void;
  /** Show only posts with this tag. */
  tagId?: string | null;
  /** Takes the channel and the tag away. */
  onClearFilters?: () => void;
  onEdit?: (group: string) => void;
  onDuplicate?: (group: string) => void;
  /** The one client on screen; without it posts cannot be sent in one go. */
  client?: { id: string; name: string } | null;
}

const emptyMessages: Record<PostListFilter, string> = {
  all: 'No upcoming posts. Create one to fill your calendar.',
  scheduled: 'Nothing is scheduled right now.',
  draft: 'No drafts saved.',
  with_client: 'Nothing is waiting for the client.',
  change_asked: 'No post was sent back for a change.',
  published: 'Nothing has been published yet.',
  error: 'No failed posts. Nice!',
};

export function PostsList({
  onEdit,
  onDuplicate,
  client,
  channel,
  onShowAllChannels,
  tagId,
  onClearFilters,
}: PostsListProps) {
  const rights = usePostRights();
  const [filter, setFilter] = useState<PostListFilter>('all');
  const [page, setPage] = useState(1);
  const [busyGroup, setBusyGroup] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const sendsMany = rights.canApprove && client;

  const { data, error, isLoading, mutate } = usePostsList(page, filter, channel?.id, tagId);
  const pages = data?.pages ?? 0;

  function changeFilter(next: PostListFilter) {
    setFilter(next);
    setPage(1);
    setPicked([]);
  }

  /** Tick box of a post that can go to the client as it is. The server checks it again. */
  function pickFor(post: PostListItemData) {
    if (
      !sendsMany ||
      post.customerId !== client.id ||
      post.approvalStep === 'REJECTED' ||
      !approvalButtons(rights, post).sendClient
    ) {
      return undefined;
    }
    const checked = picked.includes(post.group);
    return {
      checked,
      onChange: () =>
        setPicked(
          checked ? picked.filter((group) => group !== post.group) : [...picked, post.group]
        ),
    };
  }

  async function handleDelete(post: PostListItemData) {
    if (!canChangePost(rights, post.state)) {
      return;
    }
    setActionError(null);
    setBusyGroup(post.group);
    try {
      const { posts: all } = await fetchPostGroup(post.group);
      if (!window.confirm(deletePostQuestion(all.map((entry) => entry.channel)))) {
        return;
      }
      await deletePostGroup(post.group);
      await revalidatePosts();
    } catch (deleteError) {
      setActionError(deleteError instanceof Error ? deleteError.message : 'Delete failed');
    } finally {
      setBusyGroup(null);
    }
  }

  async function handleRetry(post: PostListItemData) {
    if (
      !window.confirm(
        'Publish the failed channels of this post again now? If the error says the post may already be live, check that channel first, or it could be posted twice.'
      )
    ) {
      return;
    }

    setActionError(null);
    setBusyGroup(post.group);
    try {
      await retryFailedPosts(post.group);
      await revalidatePosts();
    } catch (retryError) {
      setActionError(retryError instanceof Error ? retryError.message : 'Retry failed');
    } finally {
      setBusyGroup(null);
    }
  }

  async function handleApproval(post: PostListItemData, action: ApprovalAction) {
    let reason: string | undefined;
    if (action === 'reject') {
      const entered = window.prompt('Why is this being rejected?');
      if (entered === null) return;
      reason = entered.trim();
      if (!reason) {
        setActionError('A rejection reason is required');
        return;
      }
    }

    setActionError(null);
    setNotice(null);
    setBusyGroup(post.group);
    try {
      const result = await postApprovalAction(post.group, action, reason);
      if (result.publishDate) {
        const when = formatPostDate(result.publishDate);
        setNotice(
          result.movedTo
            ? `Approved. Its planned time had passed, so it goes out on ${when}.`
            : `Approved. It goes out on ${when}.`
        );
      }
      await revalidatePosts();
    } catch (approvalError) {
      setActionError(
        approvalError instanceof Error ? approvalError.message : 'Approval action failed'
      );
    } finally {
      setBusyGroup(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Filter posts" className="flex flex-wrap gap-1">
          {POST_LIST_FILTER_VALUES.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              onClick={() => changeFilter(value)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-sm font-medium transition',
                filter === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
              )}
            >
              {POST_LIST_FILTER_LABELS[value]}
            </button>
          ))}
        </div>
        {channel && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            Only {channel.name}
            <Button size="sm" variant="secondary" onClick={onShowAllChannels}>
              Show all channels
            </Button>
          </p>
        )}
      </div>

      {sendsMany && (
        <SendToClientBar client={client} picked={picked} onClearPicked={() => setPicked([])} />
      )}

      {actionError && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-4 text-sm"
        >
          {actionError}
        </div>
      )}

      {notice && (
        <p role="status" className="text-success text-sm">
          {notice}
        </p>
      )}

      {error && !data ? (
        <EmptyState
          title="Could not load posts"
          description={error instanceof Error ? error.message : undefined}
          action={<Button onClick={() => mutate()}>Try again</Button>}
        />
      ) : isLoading && !data ? (
        <p className="text-muted-foreground text-sm">Loading posts…</p>
      ) : data && data.results.length === 0 && (channel || tagId) ? (
        <EmptyState
          title="No posts match"
          action={<Button onClick={onClearFilters}>Clear filters</Button>}
        />
      ) : data && data.results.length === 0 ? (
        <EmptyState title="No posts here" description={emptyMessages[filter]} />
      ) : (
        <ul className="space-y-3">
          {data?.results.map((post) => (
            <PostListItem
              key={post.id}
              post={post}
              busy={busyGroup === post.group}
              onEdit={canChangePost(rights, post.state) ? onEdit : undefined}
              onDelete={canChangePost(rights, post.state) ? handleDelete : undefined}
              onDuplicate={onDuplicate}
              pick={pickFor(post)}
              onRetry={rights.canPublish ? handleRetry : undefined}
              approval={approvalButtons(rights, post)}
              onApprovalAction={handleApproval}
            />
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-sm">
            Page {page} of {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
