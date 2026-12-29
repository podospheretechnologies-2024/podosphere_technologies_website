'use client';

import { ArrowRight } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { SOURCE_LIMITS } from '../../config/research';
import { useResearchData } from '../../hooks/use-research-data';
import { errorText } from '../../lib/ai-team.client';
import { Problem } from '../ai-team/team-ui';
import { Empty, Panel } from '../growth/growth-ui';
import { AddSource } from './data/add-source';
import { KnownFacts } from './data/known-facts';
import { SourceList } from './data/source-list';
import type { ResearchTabProps } from './research-page';

/** Step 1: what only the team knows about the client. No AI works here. */
export function DataTab({ clientId, canDraft, onOpen }: ResearchTabProps) {
  const { data, error, mutate } = useResearchData(clientId);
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
      <Empty>Loading the client data…</Empty>
    );
  }

  const { sources, known } = data;
  return (
    <div className="space-y-5">
      {error && <Problem>Could not load the newest state. {errorText(error)}</Problem>}
      {canDraft && (
        <Panel title="Tell it what only you know">
          <p className="text-muted-foreground text-sm">
            Price lists, the brand book, what the client said on the phone. The report and the
            calendar ideas are made from it.
          </p>
          <AddSource
            clientId={clientId}
            isFull={sources.length >= SOURCE_LIMITS.count}
            onChanged={refresh}
          />
          <p className="text-warning text-sm">
            Do not paste passwords, card numbers or private details of customers.
          </p>
        </Panel>
      )}
      <Panel title={sources.length ? `What you added (${sources.length})` : 'What you added'}>
        <SourceList clientId={clientId} sources={sources} canDraft={canDraft} onChanged={refresh} />
      </Panel>
      <Panel title="What Podo Social already knows">
        <KnownFacts known={known} />
      </Panel>
      <div className="flex justify-end">
        <Button className="w-full sm:w-auto" onClick={() => onOpen('competitors')}>
          Next: competitors
          <ArrowRight aria-hidden className="size-4" />
        </Button>
      </div>
    </div>
  );
}
