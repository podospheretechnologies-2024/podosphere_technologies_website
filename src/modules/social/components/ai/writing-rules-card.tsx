'use client';

import dayjs from 'dayjs';
import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { ApiError, apiFetch, fetcher } from '@/shared/lib/fetcher';
import {
  WRITING_RULE_MAX_LENGTH,
  WRITING_RULES_API_ROUTE,
  WRITING_RULES_IN_PROMPT,
} from '../../config/writing-rules';
import { useClientScope } from '../../hooks/use-client-scope';
import type { WritingRuleItem, WritingRulesResponse } from '../../types/writing-rule';

type Change = { action: 'dismiss' | 'restore' } | { action: 'use' | 'edit'; rule: string };
type RuleKind = 'suggested' | 'inUse' | 'dismissed';

/** Suggestions from edits and rejections. Nothing here is used before someone approves it. */
export function WritingRulesCard() {
  const { selectedClientId } = useClientScope();
  const hasClient = selectedClientId !== null && selectedClientId !== UNASSIGNED_CLIENT_SCOPE;

  return (
    <section className="border-border bg-surface space-y-4 rounded-2xl border p-4">
      <div>
        <h2 className="text-sm font-semibold">Rules AI learned</h2>
        <p className="text-muted-foreground text-xs">
          Once a week the AI looks at posts your team changed and at change requests, and suggests
          writing rules. It only follows the rules you choose to use. Clients do not see them.
        </p>
      </div>
      {hasClient ? (
        <ClientRules key={selectedClientId} clientId={selectedClientId} />
      ) : (
        <p className="text-muted-foreground text-xs">Select a client to see its rules.</p>
      )}
    </section>
  );
}

function ClientRules({ clientId }: { clientId: string }) {
  // Named in the address, so the rules are those of the client on screen in every open tab.
  const query = `?client=${encodeURIComponent(clientId)}`;
  const { data, error, mutate } = useSWR<WritingRulesResponse>(
    `${WRITING_RULES_API_ROUTE}${query}`,
    fetcher
  );
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  /** False when it failed, so an open edit field keeps its text. */
  async function change(id: string, body: Change): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      await apiFetch(`${WRITING_RULES_API_ROUTE}/${id}${query}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong');
      return false;
    } finally {
      await mutate().catch(() => undefined);
      setBusy(false);
    }
  }

  if (error && !data) {
    const noAccess = error instanceof ApiError && [403, 404].includes(error.status);
    return (
      <p className={noAccess ? 'text-muted-foreground text-xs' : 'text-danger text-xs'}>
        {noAccess
          ? 'You need permission to edit drafts of this client to see its rules.'
          : 'Could not load the rules.'}
      </p>
    );
  }
  if (!data) return <p className="text-muted-foreground text-xs">Loading…</p>;

  const notUsed = data.inUse.length - WRITING_RULES_IN_PROMPT;
  return (
    <div className="space-y-4">
      {actionError && (
        <p role="alert" className="text-danger text-xs">
          {actionError}
        </p>
      )}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold">Suggested</h3>
        {data.suggested.length === 0 && (
          <p className="text-muted-foreground text-xs">
            No new suggestions. They come with the weekly plan, after at least 2 new edits or change
            requests.
          </p>
        )}
        {data.suggested.map((rule) => (
          <RuleRow key={rule.id} rule={rule} kind="suggested" busy={busy} onChange={change} />
        ))}
      </div>
      {data.inUse.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold">In use</h3>
          {notUsed > 0 && (
            <p className="text-warning text-xs">
              The AI follows the newest {WRITING_RULES_IN_PROMPT} rules. Stop using {notUsed} to
              have all of them followed.
            </p>
          )}
          {data.inUse.map((rule) => (
            <RuleRow key={rule.id} rule={rule} kind="inUse" busy={busy} onChange={change} />
          ))}
        </div>
      )}
      {data.dismissed.length > 0 && (
        <details className="space-y-2">
          <summary className="text-muted-foreground cursor-pointer text-xs font-semibold">
            Dismissed ({data.dismissed.length})
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            The AI does not follow these or suggest them again. Restore puts one back under
            Suggested.
          </p>
          {data.dismissed.map((rule) => (
            <RuleRow key={rule.id} rule={rule} kind="dismissed" busy={busy} onChange={change} />
          ))}
        </details>
      )}
    </div>
  );
}

function RuleRow({
  rule,
  kind,
  busy,
  onChange,
}: {
  rule: WritingRuleItem;
  kind: RuleKind;
  busy: boolean;
  onChange: (id: string, change: Change) => Promise<boolean>;
}) {
  /** The text in the edit field; null while not editing. */
  const [draft, setDraft] = useState<string | null>(null);

  async function save(text: string) {
    if (await onChange(rule.id, { action: 'edit', rule: text })) setDraft(null);
  }

  return (
    <div className="border-border space-y-2 rounded-xl border p-3 text-sm">
      {draft === null ? (
        <p className="font-medium break-words">{rule.rule}</p>
      ) : (
        <input
          value={draft}
          maxLength={WRITING_RULE_MAX_LENGTH}
          aria-label="Rule"
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          className="border-border bg-surface-muted/40 h-10 w-full rounded-xl border px-3 text-sm outline-none"
        />
      )}
      <div className="text-muted-foreground space-y-0.5 text-xs">
        <p className="break-words">Why: {rule.reason}</p>
        {rule.sources.map((source) => {
          const day = dayjs(source.publishDate);
          return (
            <p key={source.group} className="truncate">
              <Link
                href={`/dashboard/social/calendar?day=${day.format('YYYY-MM-DD')}`}
                className="text-primary underline"
              >
                Post of {day.format('D MMM')} on {source.channelName}
              </Link>
              {source.text ? `: ${source.text}` : ''}
            </p>
          );
        })}
        {rule.deletedSources > 0 && (
          <p>
            {rule.deletedSources === 1
              ? '1 post it came from is deleted.'
              : `${rule.deletedSources} posts it came from are deleted.`}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {kind === 'dismissed' ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void onChange(rule.id, { action: 'restore' })}
          >
            Restore
          </Button>
        ) : draft === null ? (
          <>
            {kind === 'suggested' && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void onChange(rule.id, { action: 'use', rule: rule.rule })}
              >
                Use this rule
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => setDraft(rule.rule)}
            >
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void onChange(rule.id, { action: 'dismiss' })}
            >
              {kind === 'suggested' ? 'Dismiss' : 'Stop using'}
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" disabled={busy || !draft.trim()} onClick={() => void save(draft)}>
              Save
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
