'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { SHARE_OUT_DAYS, SHARE_OUT_MAX } from '../../config/chat-assign';
import { useChatAssign } from '../../hooks/use-chat-assign';
import { memberNote, saveChatAssignSettings, shareOutChats } from '../../lib/chat-assign.client';
import { errorText } from '../../lib/inbox.client';
import type { ChatAssignOverview, ChatAssignSettings } from '../../types/chat-assign';
import { ErrorLine } from '../inbox/inbox-fields';
import { ChatAssignRules } from './chat-assign-rules';
import { ToggleList, type ToggleOption } from './toggle-list';

/** Settings → Who gets new chats. */
export function ChatAssignCard() {
  const { data: overview, error, mutate, hasClient } = useChatAssign();

  if (!hasClient) {
    return (
      <EmptyState
        title="Pick one client at the top"
        description="Every client has its own team, rules and switches."
      />
    );
  }
  if (!overview) {
    return error ? (
      <ErrorLine>{errorText(error, 'Could not load this')}</ErrorLine>
    ) : (
      <p role="status" className="text-muted-foreground text-sm">
        Loading…
      </p>
    );
  }
  return (
    <div key={overview.clientId} className="space-y-4">
      <SettingsForm
        overview={overview}
        onSaved={async (saved) => void (await mutate(saved, { revalidate: false }))}
      />
      <ChatAssignRules
        overview={overview}
        people={peopleOf(overview)}
        onChanged={async () => void (await mutate())}
      />
      {overview.settings.autoAssign && (
        <ShareOutCard overview={overview} onDone={async () => void (await mutate())} />
      )}
    </div>
  );
}

/** With those who are still in a list but may no longer open this client. */
function peopleOf({ members, settings, rules }: ChatAssignOverview): ToggleOption[] {
  const used = [...settings.fallbackMemberIds, ...rules.flatMap((rule) => rule.memberIds)];
  const gone = [...new Set(used)].filter((id) => !members.some((member) => member.id === id));
  return [
    ...members.map((member) => ({ id: member.id, label: member.name, note: memberNote(member) })),
    ...gone.map((id) => ({ id, label: 'Someone who lost access', note: 'gets nothing' })),
  ];
}

function Switch({
  checked,
  onChange,
  hint,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="accent-primary mt-0.5 size-4 shrink-0"
      />
      <span>
        <span className="font-medium">{children}</span>
        {hint && <span className="text-muted-foreground block text-xs">{hint}</span>}
      </span>
    </label>
  );
}

function SettingsForm({
  overview,
  onSaved,
}: {
  overview: ChatAssignOverview;
  onSaved: (saved: ChatAssignOverview) => Promise<void>;
}) {
  const { clientId, clientName, settings, crmBringsChats, crmGetsLeads } = overview;
  // Only what was changed here, so a refresh never brings back old values.
  const [changes, setChanges] = useState<Partial<ChatAssignSettings>>({});
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const form = { ...settings, ...changes };
  const dirty = Object.keys(changes).length > 0;
  const people = peopleOf(overview);

  function patch(partial: Partial<ChatAssignSettings>) {
    setChanges((current) => ({ ...current, ...partial }));
    setState('idle');
  }

  async function submit() {
    setState('saving');
    setError(null);
    try {
      await onSaved(await saveChatAssignSettings(clientId, form));
      setChanges({});
      setState('saved');
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setState('idle');
    }
  }

  return (
    <Card>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={state === 'saving'} className="space-y-5">
          <h3 className="text-base font-semibold">{clientName}</h3>
          <Switch
            checked={form.autoAssign}
            onChange={(autoAssign) => patch({ autoAssign })}
            hint="WhatsApp, Instagram, Facebook and website chats, lead forms and WhatsApp ads. Someone who wrote before stays with the same person."
          >
            Share new chats and leads out to the team
          </Switch>
          <div className="space-y-3">
            <Switch
              checked={form.ownOnly}
              onChange={(ownOnly) => patch({ ownOnly })}
              hint="Owners and admins still see all of them. Comments under posts are public, so the whole team keeps seeing those."
            >
              Team members see only their own chats and leads
            </Switch>
            {form.ownOnly && (
              <div className="space-y-3 pl-7">
                <Switch
                  checked={form.membersSeeUnassigned}
                  onChange={(membersSeeUnassigned) => patch({ membersSeeUnassigned })}
                >
                  They also see chats and leads that nobody has yet
                </Switch>
                <p className="text-muted-foreground text-xs">
                  A client portal password that a member set or knows still opens all chats there.
                  Change it on the client’s page.
                </p>
              </div>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            Nothing changes for chats and leads that already have a person.
          </p>
          <ToggleList
            label="If no rule fits, share between"
            hint={
              people.length === 0
                ? 'Nobody has the “Inbox” or “Leads” right on this client yet. Give it in Team & access.'
                : form.fallbackMemberIds.length === 0
                  ? 'With nobody here, a chat that no rule takes waits for an admin.'
                  : 'They take turns.'
            }
            options={people}
            selected={form.fallbackMemberIds}
            onChange={(fallbackMemberIds) => patch({ fallbackMemberIds })}
          />
          {crmBringsChats && (
            <div className="border-border space-y-3 rounded-lg border p-3">
              <p className="text-sm">
                Chats of the number linked with RockitCRM are shared out there, not here.
              </p>
              <Switch
                checked={form.assignCrmChats}
                onChange={(assignCrmChats) => patch({ assignCrmChats })}
                hint="RockitCRM does not hear who got the chat here, so it may have another person there."
              >
                Share them out here too
              </Switch>
            </div>
          )}
          {crmGetsLeads && (
            <p className="border-border rounded-lg border p-3 text-sm">
              RockitCRM also shares out this client’s leads: choose teams in one place only.
            </p>
          )}
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={!dirty || state === 'saving'}>
              {state === 'saving' ? 'Saving…' : 'Save'}
            </Button>
            <p role="status" className="text-muted-foreground text-sm">
              {state === 'saved' ? 'Saved' : dirty && 'Not saved yet'}
            </p>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}

function ShareOutCard({
  overview: { clientId, unassigned },
  onDone,
}: {
  overview: ChatAssignOverview;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = Math.min(unassigned, SHARE_OUT_MAX);

  async function shareOut() {
    if (!window.confirm(`Give ${now} chats and leads that nobody has to the team now?`)) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { shared, left } = await shareOutChats(clientId);
      setResult(`${shared} shared out.${left > 0 ? ` ${left} still have nobody.` : ''}`);
      await onDone();
    } catch (err) {
      setError(errorText(err, 'Could not share them out'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="text-base font-semibold">Open chats nobody has</h3>
      <p className="text-muted-foreground text-sm">
        {unassigned === 0
          ? `Every open chat and lead of the last ${SHARE_OUT_DAYS} days has a person.`
          : `${unassigned} open chats and leads of the last ${SHARE_OUT_DAYS} days have nobody. New ones are shared out by themselves; these wait for you.`}
      </p>
      {error && <ErrorLine>{error}</ErrorLine>}
      {result && (
        <p role="status" className="text-sm">
          {result}
        </p>
      )}
      {unassigned > 0 && (
        <Button variant="secondary" disabled={busy} onClick={() => void shareOut()}>
          {busy ? 'Sharing out…' : `Share out ${now}`}
        </Button>
      )}
    </Card>
  );
}
