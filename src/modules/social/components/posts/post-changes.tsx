'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { POSTS_API_ROUTE } from '../../hooks/use-posts';
import { formatPostDate } from '../../lib/posts.client';
import type { PostChanges as Changes } from '../../types/post-changes';
import { PostChangesPanel } from './post-changes-panel';

/** For the team: what the client will see as changed. Loads when it is opened. */
export function PostChanges({ group }: { group: string }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useSWR<{ changes: Changes | null }>(
    open ? `${POSTS_API_ROUTE}/${encodeURIComponent(group)}/changes` : null,
    fetcher
  );
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-primary min-h-6 text-xs font-medium hover:underline"
      >
        {open ? 'Hide what changed' : 'See what changed'}
      </button>
      {open &&
        (data?.changes ? (
          <PostChangesPanel changes={data.changes} viewer="team" formatDate={formatPostDate} />
        ) : (
          <p role="status" className="text-muted-foreground text-xs">
            {error
              ? 'Could not load the changes. Close this and open it again.'
              : data
                ? 'There is no new version yet. The client had only the one they sent back.'
                : 'Loading…'}
          </p>
        ))}
    </div>
  );
}
