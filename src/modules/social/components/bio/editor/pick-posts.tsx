'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { usePostsList } from '../../../hooks/use-posts';
import type { PostListItem } from '../../../types/post';
import { Empty } from '../../growth/growth-ui';
import { MediaThumb } from '../../posts/composer/media-thumb';

interface PickPostsProps {
  max: number;
  /** Groups that are on the page already. */
  taken: readonly string[];
  onClose: () => void;
  onPick: (posts: PostListItem[]) => void;
}

/** One entry per post; the list has one per channel. A post without a file has nothing to show. */
export function postsToPick(posts: readonly PostListItem[]): PostListItem[] {
  const byGroup = new Map<string, PostListItem>();
  for (const post of posts) {
    if (post.media.length > 0 && !byGroup.has(post.group)) byGroup.set(post.group, post);
  }
  return [...byGroup.values()];
}

export function PickPostsBody({ max, taken, onClose, onPick }: PickPostsProps) {
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<PostListItem[]>([]);
  const { data, error, mutate } = usePostsList(page, 'published');
  const posts = postsToPick(data?.results ?? []);
  const isPicked = (post: PostListItem) => picked.some(({ group }) => group === post.group);

  function toggle(post: PostListItem) {
    setPicked((current) =>
      current.some(({ group }) => group === post.group)
        ? current.filter(({ group }) => group !== post.group)
        : [...current, post]
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {error && !data ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-danger">Could not load the published posts.</span>
          <Button size="sm" variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <Empty>Loading the published posts…</Empty>
      ) : posts.length === 0 ? (
        <Empty>
          {data.total === 0
            ? 'This client has no published posts yet. A post can be added here once it is out.'
            : 'The posts on this page have no picture.'}
        </Empty>
      ) : (
        <ul
          aria-label="Published posts"
          className="grid max-h-[30rem] auto-rows-max grid-cols-3 gap-2 overflow-y-auto p-0.5 sm:grid-cols-5"
        >
          {posts.map((post) => {
            const onPage = taken.includes(post.group);
            const [first] = post.media;
            return (
              <li key={post.group}>
                <button
                  type="button"
                  aria-pressed={isPicked(post)}
                  disabled={onPage || (picked.length >= max && !isPicked(post))}
                  onClick={() => toggle(post)}
                  className={cn(
                    'bg-surface-muted relative block aspect-[4/5] w-full overflow-hidden rounded-lg border-2 disabled:cursor-not-allowed disabled:opacity-40',
                    isPicked(post) ? 'border-primary' : 'hover:border-border border-transparent'
                  )}
                >
                  <MediaThumb media={first} sizes="160px" />
                  <span className="sr-only">
                    {post.content.slice(0, 80) || 'Post'} on {post.channel.name}
                  </span>
                  {onPage && (
                    <span className="absolute inset-x-0 bottom-0 bg-black/70 py-1 text-xs text-white">
                      On the page
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {data && data.pages > 1 && (
          <span className="mr-auto flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= data.pages}
              onClick={() => setPage(page + 1)}
            >
              Older
            </Button>
          </span>
        )}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={picked.length === 0}
          onClick={() => {
            onPick(picked);
            onClose();
          }}
        >
          Add {picked.length || ''} post{picked.length === 1 ? '' : 's'}
        </Button>
      </div>
    </div>
  );
}

export function PickPosts({ open, ...props }: PickPostsProps & { open: boolean }) {
  return (
    <Modal
      open={open}
      size="lg"
      title="Add posts"
      description="Only posts that are published. In the next step each one gets a product."
      onClose={props.onClose}
    >
      {open && <PickPostsBody {...props} />}
    </Modal>
  );
}
