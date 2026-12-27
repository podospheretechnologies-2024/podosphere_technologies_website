'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { useInboxReport } from '../../hooks/use-inbox-tools';
import { minutesText } from '../../lib/inbox-tools.client';
import { errorText } from '../../lib/inbox.client';
import type { InboxReport, InboxReportRow } from '../../types/inbox-tools';

const RANGES = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
] as const;

const answerTime = ({ medianMinutes }: InboxReportRow) =>
  medianMinutes === null ? '–' : minutesText(medianMinutes);

export function ReportPanel() {
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('7');
  const { data: report, error, mutate } = useInboxReport(range === '7' ? 7 : 30);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          How fast people got an answer, today included.
        </p>
        <SegmentedControl label="Days to show" options={RANGES} value={range} onChange={setRange} />
      </div>
      {report ? (
        <ReportBody report={report} />
      ) : error ? (
        <EmptyState
          title="Could not load the report"
          description={errorText(error, 'Something went wrong')}
          action={
            <Button variant="secondary" onClick={() => void mutate()}>
              Try again
            </Button>
          }
        />
      ) : (
        <p role="status" className="text-muted-foreground py-10 text-center text-sm">
          Loading the report…
        </p>
      )}
    </div>
  );
}

function ReportBody({ report }: { report: InboxReport }) {
  const { total, byClient, byPlatform, byDay, targetHours, partial } = report;
  if (total.questions === 0) {
    return (
      <EmptyState
        title="No questions in these days"
        description="Pick more days, or another client at the top."
      />
    );
  }

  return (
    <>
      {partial && (
        <p className="text-warning text-sm">
          Very busy days: this shows the newest 20,000 messages.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BigNumber label="Questions" value={total.questions} />
        <BigNumber label="Answered by team" value={total.answeredByTeam} />
        <BigNumber label="Still waiting" value={total.waiting} />
        <BigNumber label="Usual answer time" value={answerTime(total)} />
      </dl>
      <p className="text-muted-foreground text-sm">
        {total.withinTargetPercent !== null &&
          `${total.withinTargetPercent}% of the team’s answers came within ${targetHours} hours. `}
        {total.answeredAuto > 0 && `Auto replies answered ${total.answeredAuto} first. `}A question
        counts from the first message until someone answers. “Still waiting” is only about questions
        from these days, in chats that are open. Comments with only an emoji or a short “nice” are
        left out.
      </p>
      <RowsTable title="Clients" rows={byClient} />
      <RowsTable title="Channels" rows={byPlatform} />
      <DayBars days={byDay} />
    </>
  );
}

function BigNumber({ label, value }: { label: string; value: number | string }) {
  return (
    <Card className="p-4">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </Card>
  );
}

function RowsTable({ title, rows }: { title: string; rows: InboxReportRow[] }) {
  const cell = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
  return (
    <Card className="p-0">
      <h2 className="px-5 pt-4 pb-2 text-base font-semibold">{title}</h2>
      <div className="overflow-x-auto px-2 pb-3">
        <table className="w-full text-sm">
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Name
              </th>
              {['Questions', 'By team', 'Auto', 'Waiting', 'Usual time', 'In time'].map((name) => (
                <th key={name} scope="col" className="px-3 py-2 text-right font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="min-w-32 px-3 py-2 text-left font-medium">
                  {row.name}
                </th>
                <td className={cell}>{row.questions}</td>
                <td className={cell}>{row.answeredByTeam}</td>
                <td className={cell}>{row.answeredAuto}</td>
                <td className={cell}>{row.waiting}</td>
                <td className={cell}>{answerTime(row)}</td>
                <td className={cell}>
                  {row.withinTargetPercent === null ? '–' : `${row.withinTargetPercent}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DayBars({ days }: { days: InboxReport['byDay'] }) {
  const most = Math.max(...days.map((day) => day.questions), 1);
  return (
    <Card>
      <h2 className="text-base font-semibold">Day by day</h2>
      <p className="text-muted-foreground mb-3 text-sm">
        The whole bar is questions, the dark part is what the team answered.
      </p>
      <ul className="space-y-1.5">
        {days.map(({ date, questions, answeredByTeam }) => (
          <li key={date} className="flex items-center gap-3 text-xs">
            <span className="text-muted-foreground w-20 shrink-0">{dayName(date)}</span>
            <span aria-hidden className="bg-surface-muted h-3 min-w-0 flex-1 rounded">
              <span
                className="bg-primary/30 block h-full overflow-hidden rounded"
                style={{ width: `${(questions / most) * 100}%` }}
              >
                <span
                  className="bg-primary block h-full"
                  style={{ width: `${questions && (answeredByTeam / questions) * 100}%` }}
                />
              </span>
            </span>
            <span className="w-24 shrink-0 text-right tabular-nums">
              {answeredByTeam} of {questions}
              <span className="sr-only"> answered by the team</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The date is a calendar day, so it is shown without any time zone shift. */
function dayName(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
