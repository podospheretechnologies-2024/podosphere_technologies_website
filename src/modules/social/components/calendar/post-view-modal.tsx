'use client';

import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { MEDIA_FORMAT_NAMES } from '../../config/media';
import { POST_STATUS, postStatus } from '../../config/post-status';
import { usePostGroup } from '../../hooks/use-posts';
import { formatPostDate } from '../../lib/posts.client';
import type { PostGroup } from '../../types/post';
import { ProviderMark } from '../channels/provider-mark';
import { ClientNotesList } from '../posts/client-notes-list';

/** One post to look at: for people who may not change it, and for posts that are already out. */
export function PostViewModal({
  group,
  onDuplicate,
  onClose,
}: {
  group: string | null;
  onDuplicate?: (group: string) => void;
  onClose: () => void;
}) {
  const { data, error } = usePostGroup(group);
  return (
    <Modal open={group !== null} title="Post" size="lg" onClose={onClose}>
      {group === null ? null : error ? (
        <p role="alert" className="text-danger text-sm">
          {error instanceof Error ? error.message : 'Could not load the post'}
        </p>
      ) : !data ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <div className="space-y-4">
          <PostView post={data} />
          {onDuplicate && (
            <Button variant="secondary" size="sm" onClick={() => onDuplicate(group)}>
              Duplicate
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}

function PostView({ post }: { post: PostGroup }) {
  const status = POST_STATUS[postStatus(post)];
  // Channels nearly always share one text; each other text is shown with its own channels.
  const versions = new Map<string, PostGroup['posts']>();
  for (const channel of post.posts) {
    const key = JSON.stringify([channel.firstComment, channel.values]);
    versions.set(key, [...(versions.get(key) ?? []), channel]);
  }
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', status.badge)}>
          {status.label}
        </span>
        <time dateTime={post.publishDate}>{formatPostDate(post.publishDate)}</time>
      </p>
      <ClientNotesList notes={post.clientNotes} />
      {[...versions].map(([key, channels]) => (
        <section key={key} className="border-border space-y-3 rounded-xl border p-4">
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
            {channels.map(({ channel }) => (
              <span key={channel.id} className="flex items-center gap-1.5">
                <ProviderMark
                  identifier={channel.providerIdentifier}
                  name={channel.providerName}
                  size="sm"
                  className="size-4"
                />
                {channel.name}
              </span>
            ))}
          </p>
          {channels[0].values.map((value, index) => (
            <div key={index} className="space-y-2">
              {index > 0 && <p className="text-muted-foreground text-xs">Comment {index}</p>}
              <p className="text-sm break-words whitespace-pre-wrap">
                {value.content || <span className="text-muted-foreground italic">Media only</span>}
              </p>
              {value.media[0]?.format && value.media[0].format !== 'post' && (
                <p className="text-muted-foreground text-xs">
                  Goes out as: {MEDIA_FORMAT_NAMES[value.media[0].format]}
                </p>
              )}
              {value.media.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {value.media.map((item) =>
                    item.type === 'video' ? (
                      <video
                        key={item.id}
                        src={item.url}
                        controls
                        preload="metadata"
                        className="bg-surface-muted h-40 max-w-full rounded-lg"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={item.id}
                        src={item.url}
                        alt={item.alt ?? ''}
                        className="bg-surface-muted h-40 max-w-full rounded-lg object-contain"
                      />
                    )
                  )}
                </div>
              )}
            </div>
          ))}
          {channels[0].firstComment && (
            <p className="text-sm break-words whitespace-pre-wrap">
              <span className="text-muted-foreground text-xs">First comment</span>
              <br />
              {channels[0].firstComment}
            </p>
          )}
        </section>
      ))}
    </>
  );
}
