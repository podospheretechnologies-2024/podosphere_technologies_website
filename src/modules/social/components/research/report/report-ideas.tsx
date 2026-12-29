'use client';

import { useRef, useState } from 'react';
import { PLAN_FORMAT_LABELS } from '../../../config/research';
import { errorText, pageLink } from '../../../lib/ai-team.client';
import { keepReportIdeas } from '../../../lib/research-report';
import type { ResearchIdea } from '../../../types/ai-team';
import { Empty, Pill } from '../../growth/growth-ui';
import { Problem } from '../../ai-team/team-ui';
import { SourceList } from './source-list';

const sourcesOf = (idea: ResearchIdea) =>
  idea.sources.map((source) => {
    const link = pageLink(source);
    return link ? { label: link.label, url: link.href } : { label: source, url: null };
  });

export function ReportIdeas({
  clientId,
  ideas,
  canDraft,
  onChanged,
}: {
  clientId: string;
  ideas: readonly ResearchIdea[];
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}) {
  /** Ticks on screen until the server has them. */
  const [ticks, setTicks] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Saved one after the other, so two quick ticks cannot overtake each other. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const newest = useRef(0);
  const kept = ticks ?? ideas.filter((idea) => idea.kept).map((idea) => idea.id);

  function toggle(id: string) {
    const next = kept.includes(id) ? kept.filter((item) => item !== id) : [...kept, id];
    const turn = ++newest.current;
    setTicks(next);
    setError(null);
    queue.current = queue.current.then(async () => {
      try {
        await keepReportIdeas(clientId, next);
      } catch (keepError) {
        setError(errorText(keepError));
      }
      if (turn !== newest.current) return;
      await onChanged().catch(() => undefined);
      if (turn === newest.current) setTicks(null);
    });
  }

  if (ideas.length === 0) return <Empty>No idea passed the checks this time.</Empty>;
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-sm">
        A ticked idea is used by the planner, the maker and the calendar ideas.
      </p>
      <Problem>{error}</Problem>
      <ul className="grid gap-3 lg:grid-cols-2">
        {ideas.map((idea) => (
          <li
            key={idea.id}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              {idea.format && <Pill tone="info">{PLAN_FORMAT_LABELS[idea.format]}</Pill>}
              <h4 className="min-w-0 font-semibold break-words">{idea.title}</h4>
            </div>
            <p className="break-words">{idea.ourVersion}</p>
            {idea.seen && <p className="text-muted-foreground break-words">Why: {idea.seen}</p>}
            <SourceList sources={sourcesOf(idea)} />
            <label className="mt-auto flex min-h-10 items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={kept.includes(idea.id)}
                disabled={!canDraft}
                onChange={() => toggle(idea.id)}
                className="accent-primary size-5 shrink-0"
              />
              Give to planner and maker
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
