'use client';

import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useCompetitorCompare } from '../../hooks/use-research-data';
import { errorText } from '../../lib/ai-team.client';
import { removeCompetitorFrom } from '../../lib/research-data.client';
import { ConfirmDialog, Problem } from '../ai-team/team-ui';
import { Empty, Panel } from '../growth/growth-ui';
import { AccountCards } from './competitors/account-cards';
import { AddCompetitor } from './competitors/add-competitor';
import { CompareTable } from './competitors/compare-table';
import { SiteList } from './competitors/site-list';
import type { Removing } from './competitors/compare-ui';
import type { ResearchTabProps } from './research-page';

/** Step 2: the client beside its competitors, counted by the app. No AI works here. */
export function CompetitorsTab({ clientId, canDraft, onOpen }: ResearchTabProps) {
  const { data, error, mutate } = useCompetitorCompare(clientId);
  const [removing, setRemoving] = useState<Removing | null>(null);
  const refresh = () => mutate();

  if (!data) {
    return error ? (
      <div className="flex flex-wrap items-center gap-3">
        <Problem>{errorText(error)}</Problem>
        <Button variant="secondary" onClick={() => void mutate()}>
          Try again
        </Button>
      </div>
    ) : (
      <Empty>Loading the competitors…</Empty>
    );
  }

  const { accounts, sites, canRead, days } = data;
  const hasOwn = accounts.some(({ isOurs }) => isOurs);
  const onRemove = canDraft ? setRemoving : undefined;
  return (
    <div className="space-y-5">
      {error && <Problem>Could not load the newest state. {errorText(error)}</Problem>}
      {canDraft && (
        <Panel title="Add a competitor">
          <AddCompetitor clientId={clientId} canRead={canRead} onChanged={refresh} />
        </Panel>
      )}

      <Panel title="Side by side on Instagram">
        <p className="text-muted-foreground text-sm">
          Counted from the posts of the last {days} days, for everybody in the same way.
          {!hasOwn && ' Connect the Instagram account of this client to see it here too.'}
        </p>
        {accounts.length === 0 ? (
          <Empty>No account yet. Two or three competitors are a good start.</Empty>
        ) : (
          <>
            <CompareTable accounts={accounts} onRemove={onRemove} />
            <AccountCards accounts={accounts} onRemove={onRemove} />
          </>
        )}
        <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
          <li>Only business and creator accounts can be read. They are read once a day.</li>
          <li>
            Instagram gives about the last 50 posts of another account. Posts a week are worked out
            from the days these posts cover.
          </li>
          <li>
            A usual post is the one in the middle, not the average. Posts younger than 2 days are
            left out there, they still collect likes.
          </li>
          <li>Nobody can see here what they spend on ads or what they sell.</li>
        </ul>
      </Panel>

      <SiteList sites={sites} onRemove={onRemove} />

      <div className="flex justify-end">
        <Button className="w-full sm:w-auto" onClick={() => onOpen('reels')}>
          Next: reels
          <ArrowRight aria-hidden className="size-4" />
        </Button>
      </div>

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          confirmLabel="Remove"
          busyLabel="Removing…"
          onConfirm={async () => {
            await removeCompetitorFrom(clientId, removing.kind, removing.id);
            await refresh();
          }}
          onClose={() => setRemoving(null)}
        >
          <p>
            {removing.kind === 'account'
              ? 'It is the same list as on Trends and on Instagram & Facebook, so it goes there too, with the numbers that were saved. Added again, it starts from new.'
              : 'It is the same list as on the AI team page, so it goes there too.'}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
