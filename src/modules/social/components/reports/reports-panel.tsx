'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { apiFetch } from '@/shared/lib/fetcher';
import { DEFAULT_ORG_TIMEZONE, todayIn } from '@/shared/lib/metric-window';
import { useClientScope, useClientScopeKey } from '../../hooks/use-client-scope';
import { SendReportDialog, type SentReport } from './send-report-dialog';

interface Report {
  id: string;
  title: string;
  body: string;
  narrative?: string | null;
  pdfUrl: string | null;
  createdAt: string;
  periodStart?: string;
  periodEnd?: string;
  customerId: string | null;
  sentAt: string | null;
  emailed: boolean;
}

function SendStatus({ report }: { report: Report }) {
  if (!report.sentAt && !(report.pdfUrl && report.customerId)) return null;
  const date = report.sentAt
    ? new Date(report.sentAt).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium',
        date ? 'bg-surface-muted text-muted-foreground' : 'bg-warning/15 text-warning'
      )}
    >
      {!date
        ? 'Ready to send'
        : report.emailed
          ? `Sent on ${date}`
          : `In client portal since ${date}`}
    </span>
  );
}

/** `canSend`: OWNER/ADMIN. The API checks it again. */
export function ReportsPanel({ canSend }: { canSend: boolean }) {
  const scopeKey = useClientScopeKey();
  const { clients, selectedClientId } = useClientScope();
  const [customerId, setCustomerId] = useState('');
  const [month, setMonth] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [queuedHint, setQueuedHint] = useState<string | null>(null);
  const [sending, setSending] = useState<Report | null>(null);
  const [sentHint, setSentHint] = useState<string | null>(null);

  // Only the answer to the newest request counts: an older one may arrive later.
  const newest = useRef(0);

  function load() {
    const request = ++newest.current;
    const isNewest = () => request === newest.current;
    const query = new URLSearchParams();
    if (customerId) query.set('customerId', customerId);
    if (month) query.set('month', month);
    const qs = query.toString();
    void apiFetch<Report[]>(`/api/social/reports${qs ? `?${qs}` : ''}`)
      .then((data) => {
        if (!isNewest()) return;
        setReports(data);
        setLoadError(null);
      })
      .catch((err) => {
        if (!isNewest()) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load the reports');
      })
      .finally(() => setLoaded(true));
  }

  // The client filter belongs to the client that was on screen.
  useEffect(() => setCustomerId(''), [scopeKey]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, customerId, month]);

  useEffect(() => {
    if (!queuedHint) return;
    const timer = window.setInterval(() => load(), 3000);
    const stop = window.setTimeout(() => {
      window.clearInterval(timer);
      setQueuedHint(null);
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
    // The filters too: the timer must not ask for the client or month that was on screen before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedHint, scopeKey, customerId, month]);

  async function generatePdf() {
    setBusy(true);
    setError(null);
    setQueuedHint(null);
    try {
      const response = await fetch('/api/social/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: customerId || undefined,
          month: month || undefined,
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        queued?: number;
        periodStart?: string;
      };
      if (!response.ok) throw new Error(payload.error || 'Could not queue the PDF report');
      setQueuedHint(
        payload.queued === 1
          ? 'PDF report queued — download link appears when ready.'
          : `${payload.queued ?? 0} PDF reports queued — download links appear when ready.`
      );
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not queue the PDF report');
    } finally {
      setBusy(false);
    }
  }

  function onSent(result: SentReport) {
    setSending(null);
    setSentHint(result.message);
    load();
  }

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Last month&apos;s reports are made on the 1st and wait here. A client gets a report, by
        email and in their portal, only after an owner or admin sends it.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {/* With one client picked at the top, only their reports are here. */}
        {!selectedClientId && (
          <label className="text-xs">
            <span className="text-muted-foreground mb-1 block font-medium">Client</span>
            <select
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              className="border-border bg-surface h-9 rounded-lg border px-2 text-sm"
            >
              <option value="">All clients</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="text-xs">
          <span className="text-muted-foreground mb-1 block font-medium">Month</span>
          <input
            type="month"
            value={month}
            max={todayIn(DEFAULT_ORG_TIMEZONE).slice(0, 7)}
            onChange={(event) => setMonth(event.target.value)}
            className="border-border bg-surface h-9 rounded-lg border px-2 text-sm"
          />
        </label>
        <Button type="button" onClick={() => void generatePdf()} disabled={busy}>
          {busy ? 'Queueing…' : 'Generate PDF report'}
        </Button>
      </div>
      {loadError && <p className="text-danger text-sm">Could not load the reports: {loadError}</p>}
      {loaded && !loadError && reports.length === 0 && !queuedHint && (
        <p className="text-muted-foreground text-sm">
          {customerId || month ? 'No reports match.' : 'No reports yet.'} Pick a{' '}
          {selectedClientId ? 'month' : 'client and a month'}, then generate one.
        </p>
      )}
      {queuedHint && <p className="text-muted-foreground text-sm">{queuedHint}</p>}
      {sentHint && (
        <p className="text-foreground text-sm" role="status">
          {sentHint}
        </p>
      )}
      {error && <p className="text-danger text-sm">{error}</p>}
      {reports.map((report) => (
        <article key={report.id} className="border-border rounded-2xl border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">{report.title}</h2>
              <SendStatus report={report} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {report.pdfUrl ? (
                <a
                  href={report.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-medium underline underline-offset-2"
                >
                  Download PDF
                </a>
              ) : (
                <span className="text-muted-foreground text-xs">No PDF yet</span>
              )}
              {canSend && report.pdfUrl && report.customerId && !report.sentAt && (
                <Button
                  size="sm"
                  onClick={() => {
                    setSentHint(null);
                    setSending(report);
                  }}
                >
                  Send to client
                </Button>
              )}
            </div>
          </div>
          {report.narrative && (
            <div className="border-border mt-3 rounded-xl border border-dashed p-3">
              <p className="text-foreground mb-1 text-xs font-semibold tracking-wide uppercase">
                Summary
              </p>
              <pre className="text-muted-foreground text-sm whitespace-pre-wrap">
                {report.narrative}
              </pre>
            </div>
          )}
          <pre className="text-muted-foreground mt-2 text-sm whitespace-pre-wrap">
            {report.body}
          </pre>
        </article>
      ))}
      {sending && (
        <SendReportDialog
          reportId={sending.id}
          title={sending.title}
          onClose={() => setSending(null)}
          onSent={onSent}
        />
      )}
    </div>
  );
}
