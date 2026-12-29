'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { useResearchCost } from '../../../hooks/use-research-report';
import { errorText } from '../../../lib/ai-team.client';
import { pressCost } from '../../../lib/research-report';
import type { TeamJobInfo } from '../../../types/ai-team';
import type { ResearchCost, WillRead } from '../../../types/research';
import { Empty } from '../../growth/growth-ui';
import { Problem } from '../../ai-team/team-ui';

/** Shared by the report and the calendar ideas: what is read, the press with its cost, the state. */

export function ReadList({ title, items }: { title: string; items: readonly WillRead[] }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {items.map(({ label, count }) => (
          <li key={label} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 break-words">{label}</span>
            <span className={count === 0 ? 'text-warning' : 'text-muted-foreground tabular-nums'}>
              {count === null ? 'What is there' : count === 0 ? 'None yet' : count}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WorkFileLink() {
  return (
    <Link href={`${SOCIAL_BASE_PATH}/ai-team`} className="text-primary underline">
      Open the AI team page
    </Link>
  );
}

/**
 * The one button that starts an AI run, with its cost above it. Not a submit button: Enter in a
 * field must not spend money.
 */
export function PressButton({
  clientId,
  amount,
  label,
  busyLabel,
  isBusy,
  disabled,
  onPress,
}: {
  clientId: string;
  amount: (cost: ResearchCost) => number;
  label: string;
  busyLabel: string;
  isBusy: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { data, error, isLoading } = useResearchCost(clientId);
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-sm">
        {data ? pressCost(amount(data), data) : error ? '' : 'Working out the cost…'}
        {data && !data.aiReady && (
          <>
            {' '}
            <WorkFileLink />
          </>
        )}
      </p>
      {error && !data && <Problem>The cost is not known now: {errorText(error)}</Problem>}
      <Button
        type="button"
        variant="ai"
        disabled={disabled || isBusy || isLoading || !data}
        onClick={({ currentTarget: { form } }) => {
          // The browser says which field is wrong, as it does for a submit button.
          if (!form || form.reportValidity()) onPress();
        }}
      >
        <Sparkles aria-hidden className="size-4" />
        {isBusy ? busyLabel : label}
      </Button>
    </div>
  );
}

export function JobState({
  job,
  running,
  failed,
}: {
  job: TeamJobInfo | null;
  running: string;
  failed: string;
}) {
  return (
    <>
      <div role="status" className="text-muted-foreground text-sm empty:hidden">
        {job?.state === 'QUEUED' && 'It waits for its turn. You can leave this page.'}
        {job?.state === 'RUNNING' && running}
        {job?.state === 'NEEDS_ANSWER' && (
          <>
            It is in the work file and waits for the answers. <WorkFileLink />
          </>
        )}
      </div>
      {job?.state === 'FAILED' && (
        <Problem>
          {failed} {job.note ?? 'Try again.'}
        </Problem>
      )}
    </>
  );
}

export function LoadState({
  error,
  onRetry,
  children,
}: {
  error: unknown;
  onRetry: () => void;
  children: ReactNode;
}) {
  if (!error) return <Empty>{children}</Empty>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Problem>{errorText(error)}</Problem>
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
