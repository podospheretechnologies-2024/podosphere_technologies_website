'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { apiFetch } from '@/shared/lib/fetcher';
import {
  AI_TEAM_ROLE_INFO,
  COMPETITOR_SITES_MAX,
  MADE_FORMAT_LABELS,
  MADE_LIMITS,
} from '../../config/ai-team';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useAction } from '../../hooks/use-ai-team';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import {
  addCompetitor,
  errorText,
  isBusy,
  keepIdeas,
  pageLink,
  plural,
  removeCompetitor,
  startResearch,
} from '../../lib/ai-team.client';
import { BRAND_RESEARCH_ROUTE } from '../../lib/brand-research.client';
import { trendTimeLabel } from '../../lib/trends.client';
import type {
  AiTeamOverview,
  CompetitorSiteItem,
  ResearchFinding,
  ResearchIdea,
  TeamResearch,
} from '../../types/ai-team';
import type { BrandResearchStart } from '../../types/brand-research';
import { Empty, Panel, Pill } from '../growth/growth-ui';
import { PageLinks, Problem, TextField } from './team-ui';

const FINDINGS_AT_FIRST = 8;

interface ResearcherSectionProps {
  clientId: string;
  overview: AiTeamOverview;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

export function ResearcherSection({
  clientId,
  overview,
  canDraft,
  onChanged,
}: ResearcherSectionProps) {
  const { client, research, competitors } = overview;
  const job = research?.job ?? null;
  const result = research?.result ?? null;
  return (
    <Panel title="1. Researcher">
      <p className="text-muted-foreground text-sm">
        {AI_TEAM_ROLE_INFO.RESEARCHER.does} For the brand’s own words and audience, use the{' '}
        <Link href={`${SOCIAL_BASE_PATH}/ai`} className="text-primary hover:underline">
          brand kit research
        </Link>
        . For topics that are rising now, see{' '}
        <Link href={`${SOCIAL_BASE_PATH}/trends`} className="text-primary hover:underline">
          Trends
        </Link>
        .
      </p>
      <Competitors
        clientId={clientId}
        competitors={competitors}
        canDraft={canDraft}
        onChanged={onChanged}
      />
      {canDraft && (
        <StartResearch
          clientId={clientId}
          clientName={client.name}
          hasCompetitors={competitors.length > 0}
          hasResult={result !== null}
          working={isBusy(job)}
          onChanged={onChanged}
        />
      )}
      <div role="status" className="text-muted-foreground text-sm empty:hidden">
        {job?.state === 'QUEUED' && 'The research waits for its turn.'}
        {job?.state === 'RUNNING' && 'Reading the websites. This can take a few minutes.'}
        {job?.state === 'NEEDS_ANSWER' && 'The research is in the work file and waits for answers.'}
      </div>
      {job?.state === 'FAILED' && (
        <Problem>The research did not work. {job.note ?? 'Start it again.'}</Problem>
      )}
      {result && job && (
        <ResearchResult
          clientId={clientId}
          clientName={client.name}
          result={result}
          readAt={isBusy(job) ? null : job.updatedAt}
          canDraft={canDraft}
          onChanged={onChanged}
        />
      )}
    </Panel>
  );
}

function Competitors({
  clientId,
  competitors,
  canDraft,
  onChanged,
}: Omit<ResearcherSectionProps, 'overview'> & { competitors: CompetitorSiteItem[] }) {
  const [url, setUrl] = useState('');
  const { busy, error, run } = useAction<string>();
  const isFull = competitors.length >= COMPETITOR_SITES_MAX;

  async function add() {
    const added = await run('add', async () => {
      await addCompetitor(clientId, url.trim());
      await onChanged();
    });
    if (added) setUrl('');
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">
        Competitor websites ({competitors.length} of {COMPETITOR_SITES_MAX})
      </h3>
      {competitors.length > 0 && (
        <ul className="divide-border border-border divide-y rounded-lg border">
          {competitors.map((site) => {
            const link = pageLink(site.url);
            return (
              <li key={site.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-medium">{site.name}</p>
                  {link && (
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary block truncate text-xs hover:underline"
                    >
                      {link.label}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </div>
                {canDraft && (
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    disabled={busy !== null}
                    aria-label={`Remove ${site.name}`}
                    onClick={() =>
                      void run(site.id, async () => {
                        await removeCompetitor(clientId, site.id);
                        await onChanged();
                      })
                    }
                  >
                    {busy === site.id ? 'Removing…' : 'Remove'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {competitors.length === 0 && <Empty>No competitor yet. Two or three are a good start.</Empty>}
      {canDraft &&
        (isFull ? (
          <Empty>That is the most for one client. Remove one to add another.</Empty>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void add();
            }}
          >
            <Input
              value={url}
              inputMode="url"
              autoComplete="off"
              aria-label="Website of a competitor"
              placeholder="competitor.com"
              onChange={(event) => setUrl(event.target.value)}
              className="min-w-0 flex-1 sm:max-w-sm"
            />
            <Button type="submit" variant="secondary" disabled={busy !== null || !url.trim()}>
              {busy === 'add' ? 'Adding…' : 'Add website'}
            </Button>
          </form>
        ))}
      <Problem>{error}</Problem>
    </div>
  );
}

function StartResearch({
  clientId,
  clientName,
  hasCompetitors,
  hasResult,
  working,
  onChanged,
}: {
  clientId: string;
  clientName: string;
  hasCompetitors: boolean;
  hasResult: boolean;
  working: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const scopeKey = useClientScopeKey();
  // The website we already know from the brand kit. Without it the field just starts empty.
  const { data: start } = useSWR<BrandResearchStart>(
    [BRAND_RESEARCH_ROUTE, scopeKey],
    ([url]: [string, string]) => apiFetch<BrandResearchStart>(url),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const [typed, setTyped] = useState<string | null>(null);
  const [wish, setWish] = useState('');
  const { busy, error, run } = useAction<'start'>();
  const website = typed ?? start?.website ?? '';

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run('start', async () => {
          await startResearch(clientId, { website, wish });
          await onChanged();
        });
      }}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <TextField
          label={`Website of ${clientName}`}
          value={website}
          onChange={setTyped}
          placeholder="example.com"
          hint="Read too, so you see what the client already has."
        />
        <TextField
          label="What should it look for? (optional)"
          value={wish}
          onChange={setWish}
          maxLength={MADE_LIMITS.wish}
          placeholder="Offers for new customers"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          variant="ai"
          disabled={working || busy !== null || (!hasCompetitors && !website.trim())}
        >
          <Sparkles aria-hidden className="size-4" />
          {working ? 'Researching…' : hasResult ? 'Research again' : 'Start research'}
        </Button>
        {hasResult && !working && (
          <p className="text-muted-foreground text-xs">
            The new result takes the place of this one.
          </p>
        )}
        {!hasCompetitors && !website.trim() && (
          <p className="text-muted-foreground text-xs">Add a website first.</p>
        )}
      </div>
      <Problem>{error}</Problem>
    </form>
  );
}

function ResearchResult({
  clientId,
  clientName,
  result,
  readAt,
  canDraft,
  onChanged,
}: {
  clientId: string;
  clientName: string;
  result: TeamResearch;
  readAt: string | null;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}) {
  return (
    <div className="border-border space-y-5 border-t pt-4">
      <div className="space-y-1.5">
        <h3 className="text-sm font-medium">
          Websites that were read
          {readAt && (
            <span className="text-muted-foreground font-normal"> ({trendTimeLabel(readAt)})</span>
          )}
        </h3>
        <ul className="flex flex-col gap-1 text-sm">
          {result.read.map((site, index) => (
            <li key={`${site.url}:${index}`} className="break-words">
              {site.name}:{' '}
              <span className="text-muted-foreground">{plural(site.pages, 'page')}</span>
              {site.note && <span className="text-warning"> · {site.note}</span>}
            </li>
          ))}
        </ul>
      </div>
      <FindingsTable findings={result.findings} clientName={clientName} />
      <Ideas
        clientId={clientId}
        ideas={result.ideas}
        leftOut={result.leftOut}
        canDraft={canDraft}
        onChanged={onChanged}
      />
    </div>
  );
}

function FindingsTable({
  findings,
  clientName,
}: {
  findings: ResearchFinding[];
  clientName: string;
}) {
  const [showAll, setShowAll] = useState(false);
  if (findings.length === 0) return <Empty>Nothing worth noting was seen on these websites.</Empty>;
  const shown = showAll ? findings : findings.slice(0, FINDINGS_AT_FIRST);
  const cell = 'px-3 py-2 align-top break-words';
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium">What was seen</h3>
      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[40rem] table-fixed text-left text-sm">
          <thead className="bg-surface-muted text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="w-2/5 px-3 py-2 font-medium">
                What
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Who has it
              </th>
              <th scope="col" className="w-28 px-3 py-2 font-medium">
                Do we have it?
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Seen on
              </th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {shown.map((finding, index) => (
              <tr key={index}>
                <td className={cell}>
                  {finding.what}
                  <span className="text-muted-foreground block text-xs">{finding.kind}</span>
                </td>
                <td className={cell}>{finding.who.join(', ')}</td>
                <td className={cell}>
                  {finding.weHaveIt === null ? (
                    <span
                      className="text-muted-foreground"
                      title={`The website of ${clientName} was not read`}
                    >
                      Not checked
                    </span>
                  ) : (
                    <Pill tone={finding.weHaveIt ? 'good' : 'warn'}>
                      {finding.weHaveIt ? 'Yes' : 'No'}
                    </Pill>
                  )}
                </td>
                <td className={`${cell} text-xs`}>
                  <PageLinks sources={finding.sources} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {findings.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
          Show all {findings.length}
        </Button>
      )}
    </div>
  );
}

function Ideas({
  clientId,
  ideas,
  leftOut,
  canDraft,
  onChanged,
}: {
  clientId: string;
  ideas: ResearchIdea[];
  leftOut: number;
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
        await keepIdeas(clientId, next);
      } catch (keepError) {
        setError(errorText(keepError));
      }
      if (turn !== newest.current) return;
      await onChanged().catch(() => undefined);
      if (turn === newest.current) setTicks(null);
    });
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Ideas for our own version ({ideas.length})</h3>
      <Problem>{error}</Problem>
      {ideas.length === 0 && <Empty>No idea passed the checks this time.</Empty>}
      <ul className="grid gap-3 lg:grid-cols-2">
        {ideas.map((idea) => (
          <li
            key={idea.id}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone="info">
                {idea.use === 'website'
                  ? 'For the website'
                  : idea.format
                    ? MADE_FORMAT_LABELS[idea.format]
                    : 'For a post'}
              </Pill>
              <h4 className="min-w-0 font-semibold break-words">{idea.title}</h4>
            </div>
            <p className="break-words">
              <span className="text-muted-foreground">Seen: </span>
              {idea.seen}
            </p>
            <p className="break-words">
              <span className="text-muted-foreground">Our version: </span>
              {idea.ourVersion}
            </p>
            <div className="text-xs">
              <PageLinks sources={idea.sources} />
            </div>
            <label className="mt-auto flex items-center gap-2 pt-1 font-medium">
              <input
                type="checkbox"
                checked={kept.includes(idea.id)}
                disabled={!canDraft}
                onChange={() => toggle(idea.id)}
                className="accent-primary size-4"
              />
              Give to planner and maker
            </label>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        Written by AI. Take the idea, not another brand’s words or pictures.
        {leftOut > 0 && ` Left out by the checks: ${leftOut}.`}
      </p>
    </div>
  );
}
