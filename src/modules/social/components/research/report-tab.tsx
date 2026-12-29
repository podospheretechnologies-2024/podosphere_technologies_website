'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { RESEARCH_LIMITS } from '../../config/research';
import { useAction } from '../../hooks/use-ai-team';
import { useLeaveWarning } from '../../hooks/use-leave-warning';
import { useReport } from '../../hooks/use-research-report';
import { isBusy } from '../../lib/ai-team.client';
import { readTopics, reportText, startReport } from '../../lib/research-report';
import { trendDateLabel } from '../../lib/trends.client';
import type { ReportOverview, ResearchReport } from '../../types/research';
import { Panel } from '../growth/growth-ui';
import { Problem, TextField } from '../ai-team/team-ui';
import { PHONE_FIELD } from './data/add-source';
import { JobState, LoadState, PressButton, ReadList } from './report/press-ui';
import { ReportIdeas } from './report/report-ideas';
import { FindingsPart, MixPart, NumbersPart } from './report/report-parts';
import { ReportPrint } from './report/report-print';
import type { ResearchTabProps } from './research-page';

export function ReportTab({ clientId, canDraft, onOpen }: ResearchTabProps) {
  const { data, error, mutate } = useReport(clientId);
  if (!data) {
    return (
      <LoadState error={error} onRetry={() => void mutate()}>
        Loading the report…
      </LoadState>
    );
  }
  return (
    <div className="space-y-5">
      <Panel title="Make the report">
        <p className="text-muted-foreground text-sm">
          The AI reads what you collected, up to a limit, and writes what stands out, what to post
          and why. The report shows what was read. Nothing is posted.
        </p>
        <ReadList title="What it will read" items={data.willRead} />
        {canDraft && <StartForm clientId={clientId} overview={data} onStarted={mutate} />}
        <JobState
          job={data.job}
          running="Reading and writing. This takes about 3 to 6 minutes. You can leave this page."
          failed="The report did not work."
        />
      </Panel>
      {data.result && (
        <ReportResult
          // Ticks of the old report must not stay when a new one comes.
          key={data.readAt}
          clientId={clientId}
          client={data.client}
          report={data.result}
          readAt={data.readAt}
          canDraft={canDraft}
          onChanged={mutate}
        />
      )}
      <Button variant={data.result ? 'primary' : 'secondary'} onClick={() => onOpen('calendar')}>
        Next: calendar ideas
      </Button>
    </div>
  );
}

function StartForm({
  clientId,
  overview,
  onStarted,
}: {
  clientId: string;
  overview: ReportOverview;
  onStarted: () => Promise<unknown>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [wish, setWish] = useState('');
  /** What the last start took with it: typed, but not lost. */
  const [sent, setSent] = useState('');
  const { busy, error, run } = useAction<'start'>();
  const saved = overview.topics.join('\n');
  const text = typed ?? saved;
  const { topics, problem } = readTopics(text);
  const working = isBusy(overview.job);
  const input = text + wish;
  useLeaveWarning(input !== saved && input !== sent);
  const hasNothing =
    topics.length === 0 && overview.willRead.every(({ count }) => count === null || count === 0);

  return (
    <form
      className={cn('border-border space-y-3 border-t pt-4', PHONE_FIELD)}
      onSubmit={(event) => event.preventDefault()}
    >
      <TextField
        label="Topics to look up in the news"
        value={text}
        onChange={setTyped}
        rows={3}
        placeholder={'silk sarees\nwedding season'}
        hint={`One per line, at most ${RESEARCH_LIMITS.topics}. Short English words find the most. Topics and businesses only, no private people.`}
      />
      <Problem>{problem}</Problem>
      <p className="text-muted-foreground text-xs">
        News search by the{' '}
        <a
          href="https://www.gdeltproject.org"
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline"
        >
          GDELT Project
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        . Only titles of the last month are read, India first.
      </p>
      <TextField
        label="What do you want to know? (optional)"
        value={wish}
        onChange={setWish}
        rows={2}
        maxLength={RESEARCH_LIMITS.wish}
        placeholder="Why do our reels get fewer views than before?"
      />
      {hasNothing && (
        <p className="text-warning text-sm">
          There is nothing to read yet. Add client data or a competitor, or write a topic.
        </p>
      )}
      <PressButton
        clientId={clientId}
        amount={(cost) => cost.reportUsd}
        label={overview.result ? 'Make a new report' : 'Make the report'}
        busyLabel="Making the report…"
        isBusy={working || busy !== null}
        disabled={problem !== null || hasNothing}
        onPress={() =>
          void run('start', async () => {
            await startReport(clientId, { topics, wish });
            setSent(input);
            await onStarted();
          })
        }
      />
      {overview.result && !working && (
        <p className="text-muted-foreground text-xs">
          The new report takes the place of this one, with its ticks.
        </p>
      )}
      <Problem>{error}</Problem>
    </form>
  );
}

function ReportResult({
  clientId,
  client,
  report,
  readAt,
  canDraft,
  onChanged,
}: {
  clientId: string;
  client: string;
  report: ResearchReport;
  readAt: string | null;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const date = readAt ? trendDateLabel(readAt) : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(reportText(report, client, date));
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }

  return (
    <div className="space-y-5">
      <Panel title={`Report of ${date}`}>
        {report.summary && <p className="text-base break-words">{report.summary}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void copy()}>
            Copy as text
          </Button>
          <Button variant="secondary" onClick={() => window.print()}>
            Print or save as PDF
          </Button>
          <span role="status" className="text-muted-foreground text-sm">
            {copied === 'yes' && 'Copied'}
            {copied === 'no' && 'Your browser did not allow copying. Use print instead.'}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          Written by AI. A guess is marked as a guess. Open the source before you use a number.
          {report.leftOut > 0 && ` Left out by the checks: ${report.leftOut}.`}
        </p>
      </Panel>
      <Panel title={`Numbers of the last ${report.numbers.days} days`}>
        <NumbersPart numbers={report.numbers} />
      </Panel>
      <Panel title="Findings">
        <FindingsPart findings={report.findings} />
      </Panel>
      <Panel title="Mix for the coming month">
        <MixPart mix={report.mix} />
      </Panel>
      <Panel title={`Ideas for posts (${report.ideas.length})`}>
        <ReportIdeas
          clientId={clientId}
          ideas={report.ideas}
          canDraft={canDraft}
          onChanged={onChanged}
        />
      </Panel>
      <details className="border-border bg-surface rounded-xl border px-4 py-2 text-sm">
        <summary className="cursor-pointer py-2.5 font-medium">
          What was read ({report.read.length})
        </summary>
        <ul className="space-y-1 pb-2">
          {report.read.map(({ label, note }, index) => (
            <li key={index} className="break-words">
              {label}
              {note && <span className="text-warning"> · {note}</span>}
            </li>
          ))}
        </ul>
      </details>
      <ReportPrint report={report} client={client} date={date} />
    </div>
  );
}
