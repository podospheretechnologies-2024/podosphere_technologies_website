import { ImageIcon } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/shared/lib/cn';
import { formatDateTime } from '../../lib/inbox.client';
import type { InboxAutoPost } from '../../types/inbox';
import { PlatformMark } from './chat-avatar';

/** Every post, or one published post that people comment under. */
export function AutoPostPicker({
  posts,
  value,
  onChange,
}: {
  posts: InboxAutoPost[];
  value: string | null;
  onChange: (post: InboxAutoPost | null) => void;
}) {
  const name = useId();
  const missing = value !== null && !posts.some((post) => post.externalId === value);
  const row = 'hover:bg-surface-muted flex cursor-pointer items-center gap-3 px-3 py-2 text-sm';

  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Under which post</legend>
      <div className="border-border divide-border max-h-56 divide-y overflow-y-auto rounded-lg border">
        <label className={row}>
          <input
            type="radio"
            name={name}
            checked={value === null}
            onChange={() => onChange(null)}
            className="accent-primary size-4 shrink-0"
          />
          All posts
        </label>
        {missing && (
          <label className={cn(row, 'cursor-default')}>
            <input type="radio" name={name} checked readOnly className="accent-primary size-4" />
            One post that is not in the list any more
          </label>
        )}
        {posts.map((post) => (
          <label key={post.externalId} className={row}>
            <input
              type="radio"
              name={name}
              checked={value === post.externalId}
              onChange={() => onChange(post)}
              className="accent-primary size-4 shrink-0"
            />
            <span className="bg-surface-muted text-muted-foreground relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">
              <ImageIcon className="size-4" aria-hidden />
              {post.thumbnailUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={post.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  // Instagram's picture links expire.
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                  className="absolute inset-0 size-full object-cover"
                />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{post.text || 'No text'}</span>
              <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                <PlatformMark platform={post.platform} />
                {formatDateTime(post.publishedAt)}
              </span>
            </span>
          </label>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        {posts.length === 0
          ? 'No published post yet. Posts show up here within two hours.'
          : 'Pick one post for “comment DEMO and we’ll message you”. The rule then answers only comments under it, and before other rules. A new post can take two hours to show up.'}
      </p>
    </fieldset>
  );
}
