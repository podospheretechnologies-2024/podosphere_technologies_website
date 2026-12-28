'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { AUDIO_REMINDER, TREND_IDEA_FORMAT_LABELS } from '../../config/trends';
import { errorText, suggestTrendIdeas, trendTimeLabel } from '../../lib/trends.client';
import type { TrendIdea, TrendIdeas } from '../../types/trend';
import { Empty, ErrorLine, Panel, Pill } from '../growth/growth-ui';

interface TrendIdeasPanelProps {
  clientId: string;
  clientName: string;
  aiReady: boolean;
  ideas: TrendIdeas | null;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
  onMakeDraft: (idea: TrendIdea) => void;
}

export function TrendIdeasPanel({
  clientId,
  clientName,
  aiReady,
  ideas,
  canDraft,
  onChanged,
  onMakeDraft,
}: TrendIdeasPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function suggest() {
    setBusy(true);
    setError(null);
    try {
      await suggestTrendIdeas(clientId);
    } catch (suggestError) {
      setError(errorText(suggestError));
    }
    // After an error too: the AI may have picked fitting Google searches.
    await onChanged().catch(() => undefined);
    setBusy(false);
  }

  return (
    <Panel
      title="Post ideas"
      action={
        canDraft && (
          <Button
            variant="ai"
            size="sm"
            disabled={!aiReady || busy}
            onClick={() => void suggest()}
            title={ideas ? 'New ideas take the place of these' : undefined}
          >
            <Sparkles aria-hidden className="size-4" />
            {busy ? 'Thinking…' : ideas ? 'New ideas for this client' : 'Ideas for this client'}
          </Button>
        )
      }
    >
      {!aiReady && (
        <p className="text-muted-foreground text-sm">
          AI is not set up for this client, so it cannot make ideas and Google searches are not
          sorted. Add an AI key on the{' '}
          <Link href={`${SOCIAL_BASE_PATH}/ai`} className="text-primary hover:underline">
            AI assistant page
          </Link>
          . Everything else here works without it.
        </p>
      )}
      <ErrorLine error={error} />
      {!ideas
        ? aiReady && (
            <Empty>
              The AI looks at the trends below and at what is planned for {clientName}, and writes
              up to 10 ideas. It uses AI credit, so it only runs when you press the button.
            </Empty>
          )
        : ideas.ideas.length > 0 && (
            <>
              <ul className="divide-border divide-y">
                {ideas.ideas.map((idea) => (
                  <IdeaRow
                    key={idea.id}
                    idea={idea}
                    canDraft={canDraft}
                    onMakeDraft={onMakeDraft}
                  />
                ))}
              </ul>
              <p className="text-muted-foreground text-xs">
                Written by AI on {trendTimeLabel(ideas.generatedAt)}. Check every fact before you
                use one.
                {ideas.leftOut > 0 &&
                  ` ${ideas.leftOut} more ${ideas.leftOut === 1 ? 'was' : 'were'} left out because of an unproven claim, a link or contact that is not in the brand kit, a sensitive topic or a repeat.`}
              </p>
            </>
          )}
    </Panel>
  );
}

function IdeaRow({
  idea,
  canDraft,
  onMakeDraft,
}: { idea: TrendIdea } & Pick<TrendIdeasPanelProps, 'canDraft' | 'onMakeDraft'>) {
  return (
    <li className="space-y-2 py-4 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="info">{TREND_IDEA_FORMAT_LABELS[idea.format]}</Pill>
        <h3 className="min-w-0 text-sm font-semibold break-words">{idea.hook}</h3>
      </div>
      <p className="text-sm break-words whitespace-pre-wrap">{idea.caption}</p>
      <p className="text-muted-foreground text-xs break-words">
        Why it fits: {idea.why} Based on{' '}
        <a
          href={idea.itemLink}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline"
        >
          {idea.itemTitle.slice(0, 80)}
        </a>{' '}
        ({idea.itemSource}).
      </p>
      {idea.similarTo && (
        <p className="text-warning text-xs break-words">
          A similar post is planned or was posted lately: “{idea.similarTo}”
        </p>
      )}
      {idea.itemKind === 'AUDIO' && <p className="text-warning text-xs">{AUDIO_REMINDER}</p>}
      {canDraft &&
        (idea.isDrafted ? (
          <Pill tone="good">Draft made</Pill>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => onMakeDraft(idea)}>
            Make draft
          </Button>
        ))}
    </li>
  );
}
