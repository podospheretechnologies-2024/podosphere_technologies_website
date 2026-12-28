'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';

export function PortalRequestSent({ requestsHref }: { requestsHref?: string }) {
  return (
    <p role="status" className="text-success mt-3 text-sm font-medium">
      We told the team.{' '}
      {requestsHref ? (
        <>
          Their answer comes under{' '}
          <Link href={requestsHref} className="underline underline-offset-2">
            Requests
          </Link>
          .
        </>
      ) : (
        'They will get back to you.'
      )}
    </p>
  );
}

export function PortalRequestPostForm({
  today,
  requestsHref,
}: {
  /** In the workspace's time zone (YYYY-MM-DD): the server takes no day before it. */
  today: string;
  /** Missing while the agency keeps the Requests tab closed. */
  requestsHref?: string;
}) {
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSent(false);
    try {
      await apiFetch('/api/portal/content/request-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          ...(brief.trim() ? { brief: brief.trim() } : {}),
          ...(dueDate ? { dueDate } : {}),
        }),
      });
      setTitle('');
      setBrief('');
      setDueDate('');
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send post request.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border-border bg-surface mb-10 rounded-xl border p-5 shadow-sm">
      <h3 className="text-foreground text-lg font-semibold">Request a post</h3>
      <p className="text-muted-foreground mt-1 text-sm">Tell the team what you need.</p>
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      {sent ? <PortalRequestSent requestsHref={requestsHref} /> : null}
      <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={onSubmit}>
        <label className="text-muted-foreground block text-xs font-medium sm:col-span-2">
          Title
          <input
            className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Instagram reel for Diwali offer"
            maxLength={200}
            required
            minLength={3}
          />
        </label>
        <label className="text-muted-foreground block text-xs font-medium sm:col-span-2">
          What should it say? (optional)
          <textarea
            className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            rows={3}
            value={brief}
            onChange={(event) => setBrief(event.target.value)}
            placeholder="The offer, the price, the date, and what people should do next"
            maxLength={4000}
          />
        </label>
        <label className="text-muted-foreground block text-xs font-medium">
          Needed by (optional)
          <input
            type="date"
            min={today}
            className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </label>
        <div className="flex items-end sm:col-span-1">
          <button
            type="submit"
            disabled={saving || title.trim().length < 3}
            className="bg-foreground text-background min-h-11 w-full rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            {saving ? 'Sending…' : 'Send request'}
          </button>
        </div>
      </form>
    </section>
  );
}
