'use client';

import { MessageCircle, Phone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  PortalLeadRow,
  PortalLeadsPage,
} from '@/modules/social/server/portal/portal-leads.service';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { instantDayLabel } from '@/shared/lib/day-label';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import { LoadError } from './load-error';

/** In the order a lead moves through them. */
const STAGES = [
  { id: 'new', label: 'New' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'qualified', label: 'Qualified' },
  { id: 'won', label: 'Won' },
  { id: 'lost', label: 'Lost' },
] as const;

const SEARCH_WAIT_MS = 300;

function stageLabel(stage: string): string {
  return STAGES.find((option) => option.id === stage)?.label ?? stage;
}

export function PortalLeadsPanel({
  data,
  canAct = false,
}: {
  data: PortalLeadsPage;
  /** False when the agency set Leads to "View only": stage is read-only. */
  canAct?: boolean;
}) {
  const [page, setPage] = useState(data);
  const [stage, setStage] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The list on screen is not the one that was asked for. */
  const [failed, setFailed] = useState(false);
  /** Only the answer to the newest question may change the list. */
  const asked = useRef(0);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(waiting.current), []);

  async function load(filter: { stage: string | null; search: string }, after?: string) {
    clearTimeout(waiting.current);
    asked.current += 1;
    const mine = asked.current;
    setLoading(true);
    setError(null);
    setFailed(false);
    const query = new URLSearchParams({
      ...(filter.stage ? { stage: filter.stage } : {}),
      ...(filter.search.trim() ? { search: filter.search.trim() } : {}),
      ...(after ? { after } : {}),
    });
    try {
      const next = await apiFetch<PortalLeadsPage>(`/api/portal/leads?${query}`);
      if (mine !== asked.current) return;
      setPage((current) => (after ? { ...next, leads: [...current.leads, ...next.leads] } : next));
    } catch {
      if (mine !== asked.current) return;
      if (after) setError('Could not load more leads. Try again.');
      else setFailed(true);
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }

  function pickStage(next: string | null) {
    setStage(next);
    void load({ stage: next, search });
  }

  function type(next: string) {
    setSearch(next);
    clearTimeout(waiting.current);
    waiting.current = setTimeout(() => void load({ stage, search: next }), SEARCH_WAIT_MS);
  }

  function clear() {
    setStage(null);
    setSearch('');
    void load({ stage: null, search: '' });
  }

  async function changeStage(lead: PortalLeadRow, stage: string) {
    if (!canAct) return;
    setPendingId(lead.id);
    setError(null);
    try {
      const res = await apiFetch<{ lead: PortalLeadRow }>(`/api/portal/leads/${lead.id}/stage`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage }),
      });
      setPage((current) => {
        const { byStage } = current.totals;
        return {
          ...current,
          totals: {
            ...current.totals,
            byStage: {
              ...byStage,
              [lead.stage]: (byStage[lead.stage] ?? 1) - 1,
              [res.lead.stage]: (byStage[res.lead.stage] ?? 0) + 1,
            },
          },
          leads: current.leads.map((row) => (row.id === lead.id ? { ...row, ...res.lead } : row)),
        };
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change the status. Try again.');
    } finally {
      setPendingId(null);
    }
  }

  const { totals, leads, next } = page;
  const filtered = stage !== null || search.trim() !== '';

  return (
    <>
      <div className="mb-6">
        <h2 className="text-foreground text-2xl font-bold">Leads</h2>
        <p className="text-muted-foreground mt-1">
          People who wrote from an ad, WhatsApp or a form.
          {canAct ? ' Change the status when you have talked to them.' : ''}
        </p>
      </div>

      <div
        role="group"
        aria-label="Show leads with this status"
        className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
      >
        {[{ id: null, label: 'All' }, ...STAGES].map((option) => {
          const active = stage === option.id;
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={active}
              onClick={() => pickStage(option.id)}
              className={cn(
                'rounded-xl border p-3 text-left transition',
                active
                  ? 'border-foreground bg-surface-muted'
                  : 'border-border bg-surface hover:bg-surface-muted'
              )}
            >
              <span className="text-muted-foreground block text-sm">{option.label}</span>
              <span className="text-foreground mt-0.5 block text-2xl font-bold tabular-nums">
                {(option.id ? (totals.byStage[option.id] ?? 0) : totals.all).toLocaleString(
                  'en-IN'
                )}
              </span>
            </button>
          );
        })}
      </div>

      <Input
        type="search"
        value={search}
        onChange={(event) => type(event.target.value)}
        maxLength={100}
        placeholder="Search name, phone or email"
        aria-label="Search leads by name, phone or email"
        className="mb-4"
      />

      {error ? (
        <p role="alert" className="text-danger mb-4 text-sm">
          {error}
        </p>
      ) : null}

      {failed ? (
        <LoadError
          message="Could not load your leads."
          onRetry={() => void load({ stage, search })}
        />
      ) : leads.length === 0 ? (
        <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
          {loading ? (
            'Loading…'
          ) : filtered ? (
            <>
              <p>No leads match.</p>
              <Button variant="secondary" onClick={clear} className="mt-3">
                Clear
              </Button>
            </>
          ) : (
            'No leads yet. New ones show here by themselves.'
          )}
        </div>
      ) : (
        <ul
          aria-busy={loading}
          className={cn(
            'divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border',
            loading && 'opacity-60'
          )}
        >
          {leads.map((lead) => (
            <li
              key={lead.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-foreground truncate text-sm font-medium">
                  {lead.name || lead.email || lead.phone || 'Lead'}
                </p>
                <p className="text-muted-foreground text-xs break-words">
                  {[lead.source, lead.formName, instantDayLabel(lead.createdAt), lead.email]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {lead.phone ? (
                  <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                    <a
                      href={`tel:${lead.dial ? `+${lead.dial}` : lead.phone.replace(/[^\d+]/g, '')}`}
                      className="text-foreground inline-flex min-h-10 items-center gap-1.5 underline underline-offset-2"
                    >
                      <Phone aria-hidden className="size-4" />
                      {lead.phone}
                    </a>
                    {lead.dial ? (
                      <a
                        href={`https://wa.me/${lead.dial}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-foreground inline-flex min-h-10 items-center gap-1.5 underline underline-offset-2"
                      >
                        <MessageCircle aria-hidden className="size-4" />
                        WhatsApp
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {canAct ? (
                <select
                  className="border-border bg-surface text-foreground min-h-10 w-full shrink-0 rounded-lg border px-2 py-1 text-sm font-medium sm:w-auto"
                  value={lead.stage}
                  disabled={pendingId === lead.id}
                  onChange={(event) => void changeStage(lead, event.target.value)}
                  aria-label={`Status for ${lead.name || lead.email || 'lead'}`}
                >
                  {STAGES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="bg-surface-muted text-foreground self-start rounded-full px-2 py-0.5 text-xs font-medium sm:self-auto">
                  {stageLabel(lead.stage)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {next && !failed ? (
        <div className="mt-4 text-center">
          <p className="text-muted-foreground mb-2 text-sm">
            {leads.length} of {stage ? (totals.byStage[stage] ?? leads.length) : totals.all} shown
          </p>
          <Button
            variant="secondary"
            disabled={loading}
            onClick={() => void load({ stage, search }, next)}
          >
            {loading ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}
    </>
  );
}
