'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { INBOX_AUTO_RULES_MAX } from '../../config/inbox';
import { deleteInboxAutoRule, errorText, saveInboxAutoRule } from '../../lib/inbox.client';
import type { InboxAutoOverview, InboxAutoRuleItem } from '../../types/inbox';
import { AutoRuleDialog } from './auto-rule-dialog';
import { AutoRuleSummary } from './auto-rule-summary';
import { ErrorLine } from './inbox-fields';

export function AutoRulesCard({
  overview,
  onChanged,
}: {
  overview: InboxAutoOverview;
  onChanged: () => Promise<void>;
}) {
  const { clientId, rules, posts, canEdit, settings } = overview;
  // 'new' opens an empty form.
  const [editing, setEditing] = useState<InboxAutoRuleItem | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = rules.length >= INBOX_AUTO_RULES_MAX;

  async function change(id: string, action: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(errorText(err, 'Could not save'));
    } finally {
      setBusyId(null);
    }
  }

  function toggle({ id, ...rule }: InboxAutoRuleItem) {
    void change(id, () => saveInboxAutoRule(clientId, { ...rule, active: !rule.active }, id));
  }

  function remove(rule: InboxAutoRuleItem) {
    if (window.confirm(`Delete the rule “${rule.name}”?`)) {
      void change(rule.id, () => deleteInboxAutoRule(clientId, rule.id));
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Rules</h2>
          <p className="text-muted-foreground text-sm">
            One rule answers each message. Rules for one post are checked first, then rules with
            words.
            {settings.enabled && canEdit && ' Auto replies are on, so changes count right away.'}
          </p>
        </div>
        {canEdit && (
          <Button size="sm" disabled={full} onClick={() => setEditing('new')}>
            Add rule
          </Button>
        )}
      </div>
      {full && (
        <p className="text-muted-foreground text-sm">
          You have {INBOX_AUTO_RULES_MAX} rules, the most a client can have.
        </p>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      {rules.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No rules yet.{canEdit && ' Start with a word people often write, such as “price”.'}
        </p>
      ) : (
        <ul className="divide-border divide-y">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <h3 className="text-sm font-medium [overflow-wrap:anywhere]">{rule.name}</h3>
                <AutoRuleSummary rule={rule} posts={posts} />
              </div>
              <div className="flex items-center gap-1">
                <label className="flex items-center gap-2 px-2 text-sm">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={rule.active}
                    disabled={!canEdit || busyId !== null}
                    onChange={() => toggle(rule)}
                    className="accent-primary size-4"
                  />
                  {rule.active ? 'On' : 'Off'}
                  <span className="sr-only">: {rule.name}</span>
                </label>
                {canEdit && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${rule.name}`}
                      onClick={() => setEditing(rule)}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      aria-label={`Delete ${rule.name}`}
                      disabled={busyId !== null}
                      onClick={() => remove(rule)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <AutoRuleDialog
        clientId={clientId}
        posts={posts}
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await onChanged();
        }}
      />
    </Card>
  );
}
