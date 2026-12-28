'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';

/** The platform sent several accounts for this login: the client ticks the ones that belong here. */
export function PortalPagePicker({
  pages,
  provider,
}: {
  pages: { internalId: string; name: string; username: string | null }[];
  provider?: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/portal/channels/pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, internalIds: picked }),
      });
      router.replace('/portal/channels?connected=1');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not connect the accounts.');
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="border-border bg-surface mb-8 rounded-xl border p-5 shadow-sm"
    >
      <h3 className="text-foreground text-lg font-semibold">Which accounts belong here?</h3>
      <p className="text-muted-foreground mt-1 text-sm">
        Your login manages more than one. Your agency will see and post to the ones you tick. The
        others are not saved.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <ul className="divide-border border-border mt-4 max-h-[50vh] divide-y overflow-y-auto rounded-lg border">
        {pages.map((page) => (
          <li key={page.internalId}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 text-sm">
              <input
                type="checkbox"
                checked={picked.includes(page.internalId)}
                onChange={(event) =>
                  setPicked((ids) =>
                    event.target.checked
                      ? [...ids, page.internalId]
                      : ids.filter((id) => id !== page.internalId)
                  )
                }
              />
              <span className="min-w-0">
                <span className="text-foreground block truncate font-medium">{page.name}</span>
                {page.username ? (
                  <span className="text-muted-foreground block truncate text-xs">
                    @{page.username}
                  </span>
                ) : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <button
        type="submit"
        disabled={saving || picked.length === 0}
        className="bg-foreground text-background mt-4 min-h-11 rounded-lg px-4 py-2 text-sm font-medium transition hover:opacity-90 disabled:opacity-50"
      >
        {saving ? 'Connecting…' : 'Connect the ticked accounts'}
      </button>
    </form>
  );
}
