'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import {
  PLAN_MAX_POSTS,
  PLAN_POSTS_PER_WEEK,
  PLAN_WEEKS,
  RESEARCH_LIMITS,
} from '../../config/research';
import { useAction } from '../../hooks/use-ai-team';
import { useLeaveWarning } from '../../hooks/use-leave-warning';
import { useCalendarPlan } from '../../hooks/use-research-report';
import { isBusy, plural } from '../../lib/ai-team.client';
import { startCalendar } from '../../lib/research-report';
import { trendDateLabel } from '../../lib/trends.client';
import type { CalendarOverview, CalendarPlan } from '../../types/research';
import { Panel } from '../growth/growth-ui';
import { Problem, TextField } from '../ai-team/team-ui';
import { PlanPostCard } from './calendar/plan-post';
import { SaveDrafts } from './calendar/save-drafts';
import { PHONE_FIELD } from './data/add-source';
import { JobState, LoadState, PressButton, ReadList } from './report/press-ui';
import type { ResearchTabProps } from './research-page';

const WEEK_OPTIONS = PLAN_WEEKS.map((weeks) => ({
  value: String(weeks),
  label: plural(weeks, 'week'),
}));
const PER_WEEK_OPTIONS = PLAN_POSTS_PER_WEEK.map((posts) => ({
  value: String(posts),
  label: String(posts),
}));

export function CalendarTab({ clientId, canDraft, onOpen }: ResearchTabProps) {
  const { data, error, mutate } = useCalendarPlan(clientId);
  if (!data) {
    return (
      <LoadState error={error} onRetry={() => void mutate()}>
        Loading the calendar ideas…
      </LoadState>
    );
  }
  const hasReport = data.willRead.some(({ label, count }) => label === 'Report' && count === 1);
  return (
    <div className="space-y-5">
      <Panel title="Plan posts from the research">
        <p className="text-muted-foreground text-sm">
          This plans from the research and the past posts. The{' '}
          <Link href={`${SOCIAL_BASE_PATH}/ai-team`} className="text-primary underline">
            planner of the AI team
          </Link>{' '}
          fills a month around one goal. Both write into the same calendar.
        </p>
        <ReadList title="What it will read" items={data.willRead} />
        {data.themes.length > 0 && (
          <p className="text-sm break-words">
            Campaign theme in use: {data.themes.join(', ')}. Posts in its month follow it.
          </p>
        )}
        {!hasReport && (
          <p className="text-sm">
            The ideas get better with a report.{' '}
            <button
              type="button"
              onClick={() => onOpen('report')}
              className="text-primary min-h-10 underline"
            >
              Make a report first
            </button>
          </p>
        )}
        {canDraft && <StartForm clientId={clientId} overview={data} onStarted={mutate} />}
        <JobState
          job={data.job}
          running="Planning the posts. This takes about 2 to 4 minutes. You can leave this page."
          failed="The plan did not work."
        />
      </Panel>
      {data.result && (
        <PlanList
          key={data.madeAt}
          clientId={clientId}
          overview={data}
          plan={data.result}
          canDraft={canDraft}
          onChanged={mutate}
        />
      )}
    </div>
  );
}

function StartForm({
  clientId,
  overview,
  onStarted,
}: {
  clientId: string;
  overview: CalendarOverview;
  onStarted: () => Promise<unknown>;
}) {
  const [from, setFrom] = useState(overview.startDay);
  const [weeks, setWeeks] = useState('2');
  const [perWeek, setPerWeek] = useState('3');
  const [wish, setWish] = useState('');
  /** What the last start took with it: typed, but not lost. */
  const [sent, setSent] = useState('');
  const { busy, error, run } = useAction<'start'>();
  useLeaveWarning(wish.trim() !== '' && wish !== sent);
  const working = isBusy(overview.job);
  const posts = Math.min(PLAN_MAX_POSTS, Number(weeks) * Number(perWeek));
  return (
    <form
      className={cn('border-border space-y-4 border-t pt-4', PHONE_FIELD)}
      onSubmit={(event) => event.preventDefault()}
    >
      <label className="block space-y-1 text-sm font-medium">
        <span className="block">Start day</span>
        <Input
          type="date"
          value={from}
          min={overview.startDay}
          required
          onChange={(event) => setFrom(event.target.value)}
          className="font-normal sm:w-56"
        />
      </label>
      <div className="flex flex-wrap gap-x-8 gap-y-4 [&_button]:min-h-10 [&_button]:min-w-10">
        <div className="space-y-1">
          <p className="text-sm font-medium">How long</p>
          <SegmentedControl
            label="How long"
            options={WEEK_OPTIONS}
            value={weeks}
            onChange={setWeeks}
          />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium">New posts a week</p>
          <SegmentedControl
            label="New posts a week"
            options={PER_WEEK_OPTIONS}
            value={perWeek}
            onChange={setPerWeek}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        Up to {posts} posts. Days that already have a post of this client are left alone.
      </p>
      <TextField
        label="Anything to keep in mind? (optional)"
        value={wish}
        onChange={setWish}
        rows={2}
        maxLength={RESEARCH_LIMITS.wish}
        placeholder="More posts for wedding shoppers"
      />
      <PressButton
        clientId={clientId}
        amount={(cost) => cost.calendarUsd}
        label={overview.result ? 'Make a new plan' : 'Make the plan'}
        busyLabel="Making the plan…"
        isBusy={working || busy !== null}
        disabled={!from}
        onPress={() =>
          void run('start', async () => {
            await startCalendar(clientId, {
              from,
              weeks: Number(weeks),
              perWeek: Number(perWeek),
              wish,
            });
            setSent(wish);
            await onStarted();
          })
        }
      />
      {overview.result && !working && (
        <p className="text-muted-foreground text-xs">
          The new plan takes the place of this one. Drafts in the calendar stay.
        </p>
      )}
      <Problem>{error}</Problem>
    </form>
  );
}

const toggled = (ids: readonly string[], id: string) =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];

function PlanList({
  clientId,
  overview,
  plan,
  canDraft,
  onChanged,
}: {
  clientId: string;
  overview: CalendarOverview;
  plan: CalendarPlan;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  /** Posts that are being changed. They would be saved with their old words, so none is ticked. */
  const [editing, setEditing] = useState<string[]>([]);
  const open = plan.posts.filter(
    (post) => !post.draftGroup && post.day >= overview.startDay && !editing.includes(post.id)
  );
  // A post that somebody saved or whose day is over is not ticked any more.
  const picked = open.filter((post) => ticked.includes(post.id));
  const allTicked = open.length > 0 && picked.length === open.length;
  return (
    <Panel
      title={`${plural(plan.posts.length, 'post')}${overview.madeAt ? `, made ${trendDateLabel(overview.madeAt)}` : ''}`}
      action={
        canDraft && open.length > 0 ? (
          <Button
            variant="ghost"
            onClick={() => setTicked(allTicked ? [] : open.map((post) => post.id))}
          >
            {allTicked ? 'Untick all' : 'Tick all'}
          </Button>
        ) : undefined
      }
    >
      <p className="text-muted-foreground text-sm">
        Open a post to read and change it. Tick the ones you want in the calendar.
      </p>
      <ul className="space-y-2">
        {plan.posts.map((post) => (
          <PlanPostCard
            key={post.id}
            clientId={clientId}
            post={post}
            startDay={overview.startDay}
            isDayBusy={overview.busyDays.includes(post.day)}
            isTicked={picked.some((item) => item.id === post.id)}
            isEditing={editing.includes(post.id)}
            canDraft={canDraft}
            onTick={() => setTicked((now) => toggled(now, post.id))}
            onEdit={() => {
              setTicked((now) => now.filter((id) => id !== post.id));
              setEditing((now) => toggled(now, post.id));
            }}
            onChanged={onChanged}
          />
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        Written by AI. Check the facts before you use a post.
        {plan.leftOut > 0 && ` Left out by the checks: ${plan.leftOut}.`}
      </p>
      {canDraft && (
        <SaveDrafts
          clientId={clientId}
          ids={picked.map((post) => post.id)}
          firstDay={picked[0]?.day ?? null}
          onSaved={onChanged}
        />
      )}
    </Panel>
  );
}
