'use client';

import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { ASSIGN_RULES_MAX } from '../../config/chat-assign';
import {
  deleteChatAssignRule,
  movedRule,
  orderChatAssignRules,
  ruleSummary,
  saveChatAssignRule,
} from '../../lib/chat-assign.client';
import { errorText } from '../../lib/inbox.client';
import type { ChatAssignOverview, ChatAssignRuleItem } from '../../types/chat-assign';
import { ErrorLine } from '../inbox/inbox-fields';
import { ChatAssignRuleDialog } from './chat-assign-rule-dialog';
import type { ToggleOption } from './toggle-list';

export function ChatAssignRules({
  overview: { clientId, rules, settings },
  people,
  onChanged,
}: {
  overview: ChatAssignOverview;
  people: ToggleOption[];
  onChanged: () => Promise<void>;
}) {
  // 'new' opens an empty form.
  const [editing, setEditing] = useState<ChatAssignRuleItem | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = rules.map((rule) => rule.id);
  const nameOf = (id: string) => people.find((person) => person.id === id)?.label;

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(errorText(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  }

  function toggle({ id, ...rule }: ChatAssignRuleItem) {
    void change(() => saveChatAssignRule(clientId, { ...rule, active: !rule.active }, id));
  }

  function remove({ id, name }: ChatAssignRuleItem) {
    if (window.confirm(`Delete the rule “${name}”?`)) {
      void change(() => deleteChatAssignRule(clientId, id));
    }
  }

  const move = (id: string, by: -1 | 1) =>
    void change(() => orderChatAssignRules(clientId, movedRule(ids, id, by)));

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Rules</h3>
          <p className="text-muted-foreground text-sm">
            The first rule that fits wins.
            {!settings.autoAssign && ' They work once sharing out is switched on.'}
          </p>
        </div>
        <Button size="sm" disabled={rules.length >= ASSIGN_RULES_MAX} onClick={() => setEditing('new')}>
          Add rule
        </Button>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      {rules.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No rules yet. Add one to send a country or a product to its own team.
        </p>
      ) : (
        <ol className="divide-border divide-y">
          {rules.map((rule, index) => (
            <li
              key={rule.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <h4 className="text-sm font-medium [overflow-wrap:anywhere]">{rule.name}</h4>
                <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
                  {ruleSummary(rule)}
                </p>
                <p className="text-sm [overflow-wrap:anywhere]">
                  Goes to {rule.memberIds.map(nameOf).filter(Boolean).join(', ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${rule.name} up`}
                  disabled={busy || index === 0}
                  onClick={() => move(rule.id, -1)}
                >
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${rule.name} down`}
                  disabled={busy || index === rules.length - 1}
                  onClick={() => move(rule.id, 1)}
                >
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <label className="flex items-center gap-2 px-2 text-sm">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={rule.active}
                    disabled={busy}
                    onChange={() => toggle(rule)}
                    className="accent-primary size-4"
                  />
                  {rule.active ? 'On' : 'Off'}
                  <span className="sr-only">: {rule.name}</span>
                </label>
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
                  disabled={busy}
                  onClick={() => remove(rule)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <ChatAssignRuleDialog
        clientId={clientId}
        people={people}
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
