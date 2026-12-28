'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  changeText,
  formatValue,
  periodText,
  reportAsText,
  SECTIONS_OF,
  sectionTitle,
  shortDay,
  weekday,
} from '../../lib/period-report-text';
import type {
  PeriodReport,
  PeriodReportKind,
  PeriodReportsResponse,
  ReportDays,
  ReportLines,
  ReportTable,
} from '../../types/period-report';
import { errorText, growthCall, useGrowth } from './growth-api';
import { CopyButton, Empty, ErrorLine, Field, Panel, Pill, textareaClass } from './growth-ui';

const API = '/period-reports';

export const LOSE_CHANGES = 'You have changes that are not saved. Leave without them?';

interface PeriodReportsProps {
  kind: PeriodReportKind;
  /** True while someone types changes that are not saved yet. */
  dirty: boolean;
  onDirty: (dirty: boolean) => void;
}

export function PeriodReports({ kind, dirty, onDirty }: PeriodReportsProps) {
  // The list holds the newest ones; an older one that was just made is asked for by its id.
  const [madeId, setMadeId] = useState<string | null>(null);
  const { data, error, isLoading, mutate } = useGrowth<PeriodReportsResponse>(
    madeId ? `${API}?id=${encodeURIComponent(madeId)}` : API
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const reports = data?.reports.filter((report) => report.kind === kind) ?? [];
  const shown = reports.find((report) => report.id === openId) ?? reports[0];
  const auto = kind === 'daily' ? 'dailyReportAuto' : 'weeklyReportAuto';
  const word = kind === 'daily' ? 'day' : 'week';

  async function run(action: () => Promise<string | void>, done?: string) {
    setBusy(true);
    setMessage(null);
    try {
      const said = await action();
      await mutate();
      setMessage(said || done || null);
      return true;
    } catch (e) {
      setMessage(errorText(e));
      // What was refused may have been changed by someone else.
      void mutate();
      return false;
    } finally {
      setBusy(false);
    }
  }

  const mayLeave = () => !dirty || window.confirm(LOSE_CHANGES);

  const make = (chosen: string | null, version: string | null) =>
    run(async () => {
      const { id, made } = await growthCall<{ id: string; made: boolean }>(API, 'POST', {
        kind,
        day: chosen,
        version,
      });
      setMadeId(id);
      setOpenId(id);
      return made
        ? 'Report made. Read it, change what is not right, then approve it.'
        : 'This report is already there, so it was only opened. "Make again" reads the numbers again.';
    });

  return (
    <Panel
      title={kind === 'daily' ? 'Daily report' : 'Weekly report'}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            aria-label={`Make the report of another ${word}`}
            value={day}
            onChange={(event) => setDay(event.target.value)}
            className="h-9 w-auto"
          />
          <Button
            size="sm"
            disabled={busy || !data}
            onClick={() => mayLeave() && void make(day || null, null)}
          >
            {busy ? 'Working…' : day ? `Make for this ${word}` : `Make for the last ${word}`}
          </Button>
        </div>
      }
    >
      <p className="text-muted-foreground text-xs">
        Made from the numbers saved in Podo Social. A person checks each report. Nothing is sent to
        the client from here.
      </p>
      {data && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={data.settings[auto]}
            disabled={busy || !data.canApprove}
            onChange={(event) => {
              const on = event.target.checked;
              void run(
                () => growthCall(API, 'PUT', { [auto]: on }),
                on ? 'Switched on.' : 'Switched off.'
              );
            }}
          />
          {kind === 'daily'
            ? 'Make a draft every morning after 10 AM'
            : 'Make a draft every Monday after 10 AM'}
        </label>
      )}
      {message && (
        <p role="status" className="text-muted-foreground text-sm">
          {message}
        </p>
      )}
      <ErrorLine error={error?.message ?? null} />
      {isLoading && <Empty>Loading reports…</Empty>}
      {data && reports.length === 0 && <Empty>No {kind} report yet. Make the first one.</Empty>}
      {reports.length > 1 && (
        <div role="group" aria-label="Reports" className="flex gap-1 overflow-x-auto pb-1">
          {reports.map((report) => (
            <button
              key={report.id}
              type="button"
              aria-pressed={report.id === shown?.id}
              onClick={() => mayLeave() && setOpenId(report.id)}
              className={cn(
                'border-border rounded-lg border px-3 py-1.5 text-xs whitespace-nowrap',
                report.id === shown?.id ? 'bg-primary/10 text-primary' : 'hover:bg-surface-muted'
              )}
            >
              {kind === 'daily'
                ? shortDay(report.periodEnd)
                : `${shortDay(report.periodStart)} to ${shortDay(report.periodEnd)}`}
              {report.status === 'approved' ? ' ✓' : ''}
            </button>
          ))}
        </div>
      )}
      {shown && data && (
        <ReportView
          key={shown.id}
          report={shown}
          clientName={data.clientName}
          canApprove={data.canApprove}
          busy={busy}
          onDirty={onDirty}
          // A newer report that comes in must not take the place of the one someone is editing.
          onEdit={() => setOpenId(shown.id)}
          onSave={(input) => run(() => growthCall(`${API}/${shown.id}`, 'PATCH', input), 'Saved.')}
          onApprove={(approved) =>
            run(
              () =>
                growthCall(`${API}/${shown.id}/approve`, 'POST', {
                  approved,
                  version: shown.version,
                }),
              approved ? 'Approved. Nothing was sent.' : 'Open again for changes.'
            )
          }
          onRemake={() => make(shown.periodEnd, shown.version)}
        />
      )}
    </Panel>
  );
}

interface ReportViewProps {
  report: PeriodReport;
  clientName: string;
  canApprove: boolean;
  busy: boolean;
  onDirty: (dirty: boolean) => void;
  onEdit: () => void;
  onSave: (input: { version: string; headline: string; lines: ReportLines }) => Promise<boolean>;
  onApprove: (approved: boolean) => Promise<boolean>;
  onRemake: () => Promise<boolean>;
}

function ReportView(props: ReportViewProps) {
  const { report, clientName, canApprove, busy, onEdit, onApprove, onRemake } = props;
  const [editing, setEditing] = useState(false);
  const { kind, facts, lines } = report;
  const approved = report.status === 'approved';

  if (editing) return <ReportEditor {...props} onClose={() => setEditing(false)} />;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <article className="border-border border-t-primary flex flex-col gap-4 rounded-xl border border-t-4 p-4">
        <header>
          <p className="font-semibold">{clientName}</p>
          <p className="text-muted-foreground text-xs">
            {kind === 'daily' ? 'Daily report' : 'Weekly report'} · {periodText(report)}
          </p>
          <h3 className="mt-2 text-xl leading-snug font-semibold">{report.headline}</h3>
        </header>
        {facts.table.rows.length > 0 && (
          <NumbersTable table={facts.table} currency={facts.currency} />
        )}
        {facts.source && <p className="text-muted-foreground text-xs">{facts.source}</p>}
        {facts.days && <DayBars days={facts.days} currency={facts.currency} />}
        {SECTIONS_OF[kind].map(
          (section) =>
            lines[section].length > 0 && (
              <section key={section}>
                <h4 className="text-sm font-semibold">{sectionTitle(report, section)}</h4>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  {lines[section].map((line, i) => (
                    <li key={i} className="break-words">
                      {line}
                    </li>
                  ))}
                </ul>
              </section>
            )
        )}
        {facts.month && (
          <section>
            <h4 className="mb-1 text-sm font-semibold">This month and last month</h4>
            <NumbersTable table={facts.month} currency={facts.currency} />
          </section>
        )}
      </article>

      {report.teamNotes.length > 0 && (
        <aside className="border-warning bg-warning/10 rounded-xl border border-dashed p-4 text-sm">
          <h4 className="font-semibold">Only for the team, not part of the report</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {report.teamNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </aside>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {approved ? (
          <Pill tone="good">Approved{report.approvedBy ? ` by ${report.approvedBy}` : ''}</Pill>
        ) : (
          <Pill tone="warn">To check</Pill>
        )}
        {!approved && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
              onEdit();
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )}
        {!approved && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm('Read the numbers again? Changes made to the text are replaced.')
              ) {
                void onRemake();
              }
            }}
          >
            Make again
          </Button>
        )}
        {canApprove && (
          <Button size="sm" disabled={busy} onClick={() => void onApprove(!approved)}>
            {approved ? 'Open again' : 'Approve'}
          </Button>
        )}
        {approved && <CopyButton label="Copy text" text={reportAsText(report, clientName)} />}
        <span className="text-muted-foreground text-xs">
          Numbers read {new Date(report.madeAt).toLocaleString('en-IN')}
        </span>
      </div>
    </div>
  );
}

function ReportEditor({
  report,
  busy,
  onDirty,
  onSave,
  onClose,
}: ReportViewProps & { onClose: () => void }) {
  // As it was when the editor opened: a report that someone else changed since is not written over.
  const [read] = useState(() => ({
    version: report.version,
    headline: report.headline,
    texts: Object.fromEntries(
      Object.entries(report.lines).map(([key, lines]) => [key, lines.join('\n')])
    ),
  }));
  const [headline, setHeadline] = useState(read.headline);
  const [texts, setTexts] = useState(read.texts);
  const dirty =
    headline !== read.headline || Object.keys(texts).some((key) => texts[key] !== read.texts[key]);

  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onDirty(false);
    };
  }, [dirty, onDirty]);

  const toLines = (text: string) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

  async function save() {
    const lines = Object.fromEntries(
      Object.entries(texts).map(([key, text]) => [key, toLines(text)])
    ) as ReportLines;
    if (await onSave({ version: read.version, headline: headline.trim(), lines })) onClose();
  }

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <Field label="First line">
        <textarea
          className={textareaClass}
          maxLength={500}
          value={headline}
          onChange={(event) => setHeadline(event.target.value)}
        />
      </Field>
      {SECTIONS_OF[report.kind].map((section) => (
        <Field key={section} label={`${sectionTitle(report, section)} (one point per line)`}>
          <textarea
            className={textareaClass}
            rows={Math.max(3, toLines(texts[section]).length + 1)}
            value={texts[section]}
            onChange={(event) => setTexts({ ...texts, [section]: event.target.value })}
          />
        </Field>
      ))}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || headline.trim().length < 3} onClick={() => void save()}>
          Save
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function NumbersTable({ table, currency }: { table: ReportTable; currency: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead className="text-muted-foreground text-xs">
          <tr>
            <th className="py-1 text-left font-medium">
              <span className="sr-only">Number</span>
            </th>
            {[...table.columns, ...(table.change ? ['Change'] : [])].map((column) => (
              <th key={column} className="py-1 pl-3 text-right font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.label} className="border-border border-t">
              <th scope="row" className="py-2 text-left font-normal">
                {row.label}
              </th>
              {row.values.map((value, i) => (
                <td
                  key={table.columns[i]}
                  className={cn(
                    'py-2 pl-3 text-right',
                    i === 0 ? 'text-base font-semibold' : 'text-muted-foreground'
                  )}
                >
                  {formatValue(value, row.format, currency)}
                </td>
              ))}
              {table.change && (
                <td className="text-muted-foreground py-2 pl-3 text-right">
                  {changeText(row.values[0], row.values[1]) ?? '–'}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Two bars per weekday: the week before in grey, this week in the main colour. */
function DayBars({ days, currency }: { days: ReportDays; currency: string }) {
  const max = Math.max(1, ...days.days.flatMap((day) => [day.now ?? 0, day.before ?? 0]));
  const text = (value: number | null) => formatValue(value, days.format, currency);
  return (
    <figure>
      <figcaption className="flex flex-wrap items-center gap-x-4 text-sm font-semibold">
        {days.label} each day
        <span className="text-muted-foreground flex items-center gap-1 text-xs font-normal">
          <i className="bg-primary inline-block h-2 w-2 rounded-sm" /> This week
          <i className="bg-muted-foreground/40 ml-2 inline-block h-2 w-2 rounded-sm" /> Last week
        </span>
      </figcaption>
      <div className="mt-2 grid grid-cols-7 gap-1">
        {days.days.map((day) => (
          <div
            key={day.day}
            title={`${weekday(day.day)}: ${text(day.now)}, last week ${text(day.before)}`}
          >
            <div className="border-border flex h-28 items-end justify-center gap-0.5 border-b">
              <Bar share={(day.before ?? 0) / max} className="bg-muted-foreground/40" />
              <Bar share={(day.now ?? 0) / max} className="bg-primary" />
            </div>
            <div className="text-muted-foreground mt-1 text-center text-[11px]">
              {weekday(day.day).slice(0, 3)}
            </div>
            <div className="truncate text-center text-[11px] tabular-nums">
              {text(day.now)}
              <span className="sr-only">, last week {text(day.before)}</span>
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}

function Bar({ share, className }: { share: number; className: string }) {
  return (
    <span
      aria-hidden
      className={cn('w-3 rounded-t', className)}
      style={{ height: `${Math.round(share * 100)}%` }}
    />
  );
}
