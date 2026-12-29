'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { useAction } from '../../../hooks/use-ai-team';
import { useChannels } from '../../../hooks/use-channels';
import { plural } from '../../../lib/ai-team.client';
import { revalidatePosts } from '../../../lib/posts.client';
import { makePlanDrafts } from '../../../lib/research-report';
import { Empty } from '../../growth/growth-ui';
import { ChannelSelector } from '../../posts/composer/channel-selector';
import { Problem, SkippedList } from '../../ai-team/team-ui';

/** Ticked posts become drafts for the team's own review. Nothing is scheduled or sent from here. */
export function SaveDrafts({
  clientId,
  ids,
  firstDay,
  onSaved,
}: {
  clientId: string;
  ids: string[];
  /** Of the ticked posts, for the link to the calendar. */
  firstDay: string | null;
  onSaved: () => Promise<unknown>;
}) {
  const { data } = useChannels();
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [result, setResult] = useState<{ made: number; skipped: string[]; day: string | null }>();
  const { busy, error, run } = useAction<'save'>();

  async function save() {
    setResult(undefined);
    await run('save', async () => {
      const day = firstDay;
      try {
        setResult({ ...(await makePlanDrafts(clientId, ids, channelIds)), day });
        void revalidatePosts();
      } finally {
        // Also after an error: somebody else may have saved them.
        await onSaved().catch(() => undefined);
      }
    });
  }

  return (
    <div className="border-border space-y-3 border-t pt-4">
      <h3 className="text-sm font-medium">Channels for the ticked posts</h3>
      {data && data.channels.length === 0 ? (
        <Empty>Connect a channel of this client first.</Empty>
      ) : (
        <ChannelSelector
          channels={data?.channels ?? []}
          selectedIds={channelIds}
          onToggle={(id) =>
            setChannelIds((now) =>
              now.includes(id) ? now.filter((item) => item !== id) : [...now, id]
            )
          }
        />
      )}
      <p className="text-muted-foreground text-sm">
        They are saved as drafts at the hour that works best on the first channel you pick. Nothing
        is scheduled, and the client does not see them.
      </p>
      <Button
        disabled={busy !== null || ids.length === 0 || channelIds.length === 0}
        onClick={() => void save()}
      >
        {busy ? 'Saving…' : ids.length === 1 ? 'Save 1 as a draft' : `Save ${ids.length} as drafts`}
      </Button>
      {(ids.length === 0 || channelIds.length === 0) && !busy && !result && (
        <p className="text-muted-foreground text-xs">
          {ids.length === 0 ? 'Tick a post first.' : 'Pick a channel first.'}
        </p>
      )}
      <Problem>{error}</Problem>
      <div role="status" className="space-y-2 text-sm empty:hidden">
        {result && (
          <>
            <p>
              {plural(result.made, 'draft')} saved for your team&apos;s review.{' '}
              {result.made > 0 && (
                <Link
                  href={`${SOCIAL_BASE_PATH}/calendar${result.day ? `?day=${result.day}` : ''}`}
                  className="text-primary underline"
                >
                  Open the calendar
                </Link>
              )}
            </p>
            <SkippedList skipped={result.skipped} />
          </>
        )}
      </div>
    </div>
  );
}
