'use client';

import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { instantDayLabel } from '@/shared/lib/day-label';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';

type RequestRow = {
  id: string;
  type: string;
  title: string;
  detail: string | null;
  status: string;
  reply: string | null;
  createdAt: string;
};

const TYPES = [
  { id: 'post', label: 'Post' },
  { id: 'campaign', label: 'Campaign' },
  { id: 'change', label: 'Change' },
  { id: 'other', label: 'Other' },
] as const;

const STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  done: 'Done',
  declined: 'Declined',
};

/** In the order of `STATUS_LABELS`, without the ones that no request has. */
function countByStatus(requests: readonly RequestRow[]): { status: string; count: number }[] {
  const known = Object.keys(STATUS_LABELS);
  return [...new Set([...known, ...requests.map((request) => request.status)])]
    .map((status) => ({
      status,
      count: requests.filter((request) => request.status === status).length,
    }))
    .filter(({ count }) => count > 0);
}

export function PortalRequestsPanel({
  initialRequests,
  canAct = true,
}: {
  initialRequests: RequestRow[];
  /** False when the agency set this tab to "View only": no new-request form. */
  canAct?: boolean;
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [type, setType] = useState<(typeof TYPES)[number]['id']>('post');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Null shows every request. */
  const [status, setStatus] = useState<string | null>(null);
  const counts = countByStatus(requests);
  const shown = status ? requests.filter((request) => request.status === status) : requests;

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ request: RequestRow }>('/api/portal/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          title: title.trim(),
          detail: detail.trim() || undefined,
        }),
      });
      setRequests((rows) => [res.request, ...rows]);
      setStatus(null);
      setTitle('');
      setDetail('');
      setType('post');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send request.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="mb-8">
        <h2 className="text-foreground text-2xl font-bold">Requests</h2>
        <p className="text-muted-foreground mt-1">
          Ask for a post, campaign, or change and track status here.
        </p>
      </div>

      <div
        className={
          canAct ? 'border-border bg-surface mb-8 rounded-xl border p-5 shadow-sm' : 'hidden'
        }
      >
        <p className="text-foreground mb-3 text-sm font-medium">New request</p>
        {error ? <p className="mb-3 text-sm text-red-600">{error}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-muted-foreground block text-xs font-medium">
            Type
            <select
              className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              value={type}
              onChange={(event) => setType(event.target.value as typeof type)}
            >
              {TYPES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-muted-foreground block text-xs font-medium">
            Title
            <input
              className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Instagram reel for Diwali offer"
              maxLength={200}
            />
          </label>
        </div>
        <label className="text-muted-foreground mt-3 block text-xs font-medium">
          Details (optional)
          <textarea
            className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            rows={3}
            value={detail}
            onChange={(event) => setDetail(event.target.value)}
            placeholder="What should we include?"
            maxLength={4000}
          />
        </label>
        <button
          type="button"
          disabled={saving || title.trim().length < 3}
          onClick={() => void submit()}
          className="bg-foreground text-background mt-3 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {saving ? 'Sending…' : 'Send request'}
        </button>
      </div>

      {counts.length > 1 && (
        <div role="group" aria-label="Show requests" className="mb-3 flex flex-wrap gap-2">
          {[{ status: null, count: requests.length }, ...counts].map((option) => (
            <button
              key={option.status ?? 'all'}
              type="button"
              aria-pressed={status === option.status}
              onClick={() => setStatus(option.status)}
              className={cn(
                'min-h-9 rounded-full border px-3 text-sm font-medium transition',
                status === option.status
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border hover:bg-surface-muted'
              )}
            >
              {option.status ? (STATUS_LABELS[option.status] ?? option.status) : 'All'} (
              {option.count})
            </button>
          ))}
        </div>
      )}

      {requests.length === 0 ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          No requests yet.
        </div>
      ) : (
        <ul className="space-y-3">
          {shown.map((request) => (
            <li
              key={request.id}
              className="border-border bg-surface rounded-xl border p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-foreground text-sm font-semibold">{request.title}</p>
                <span className="bg-surface-muted text-foreground rounded-full px-2 py-0.5 text-xs font-medium">
                  {STATUS_LABELS[request.status] ?? request.status}
                </span>
              </div>
              <p className="text-muted-foreground mt-1 text-xs">
                {TYPES.find((t) => t.id === request.type)?.label ?? request.type}
                {' · '}
                {instantDayLabel(request.createdAt)}
              </p>
              {request.detail ? (
                <p className="text-foreground mt-2 text-sm whitespace-pre-wrap">{request.detail}</p>
              ) : null}
              {request.reply ? (
                <p className="bg-surface-muted text-foreground mt-3 rounded-lg px-3 py-2 text-sm">
                  <span className="font-medium">Agency reply: </span>
                  {request.reply}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
