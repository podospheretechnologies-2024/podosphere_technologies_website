'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  INBOX_AUTO_DEFAULTS,
  INBOX_AUTO_DM_MAX,
  INBOX_AUTO_KEYWORD_LENGTH_MAX,
  INBOX_AUTO_KEYWORDS_MAX,
} from '../../config/inbox';
import { WHATSAPP_AUTO_REPLY_DAYS } from '../../config/whatsapp-auto-reply';
import {
  autoSettingsProblem,
  errorText,
  INBOX_AUTO_SIGNATURE_MAX,
  toAutoSettingsInput,
  type InboxMember,
} from '../../lib/inbox.client';
import type { InboxAutoSettings, SaveInboxAutoSettingsInput } from '../../types/inbox';
import { CountedTextarea, ErrorLine, Field, Select } from './inbox-fields';
import { TagInput } from './tag-input';

export function AutoSettingsCard({
  settings,
  canEdit,
  members,
  onSave,
}: {
  settings: InboxAutoSettings;
  canEdit: boolean;
  members: InboxMember[];
  onSave: (change: Partial<SaveInboxAutoSettingsInput>) => Promise<void>;
}) {
  // Only what was changed here, so a refresh or the on/off switch never brings back old values.
  const [changes, setChanges] = useState<Partial<SaveInboxAutoSettingsInput>>({});
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const form = { ...toAutoSettingsInput(settings), ...changes };
  const dirty = Object.keys(changes).length > 0;
  const assigneeMissing = !members.some((member) => member.id === form.assigneeId);

  function patch(partial: Partial<SaveInboxAutoSettingsInput>) {
    setChanges((current) => ({ ...current, ...partial }));
    setState('idle');
  }

  function toggleDay(day: number) {
    patch({
      hoursDays: form.hoursDays.includes(day)
        ? form.hoursDays.filter((item) => item !== day)
        : [...form.hoursDays, day].sort((a, b) => a - b),
    });
  }

  async function submit() {
    const problem = autoSettingsProblem(form);
    setError(problem);
    if (problem) return;
    setState('saving');
    try {
      await onSave(changes);
      setChanges({});
      setState('saved');
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setState('idle');
    }
  }

  return (
    <Card>
      <h2 className="mb-4 text-base font-semibold">Settings</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset
          disabled={!canEdit || state === 'saving'}
          className="grid items-start gap-5 lg:grid-cols-2"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Working hours from">
                <Input
                  type="time"
                  value={form.hoursStart}
                  onChange={(event) => patch({ hoursStart: event.target.value })}
                />
              </Field>
              <Field label="Until">
                <Input
                  type="time"
                  value={form.hoursEnd}
                  onChange={(event) => patch({ hoursEnd: event.target.value })}
                />
              </Field>
            </div>
            <div role="group" aria-label="Working days" className="flex flex-wrap gap-1.5">
              {WHATSAPP_AUTO_REPLY_DAYS.map((day) => {
                const on = form.hoursDays.includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleDay(day.value)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-60',
                      on
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground'
                    )}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
            <Field
              label="Time zone"
              hint={`For India this is ${INBOX_AUTO_DEFAULTS.hoursTimezone}.`}
            >
              <Input
                value={form.hoursTimezone}
                maxLength={64}
                required
                onChange={(event) => patch({ hoursTimezone: event.target.value })}
              />
            </Field>
            <Field label="Who gets chats that need a person">
              <Select
                value={form.assigneeId ?? ''}
                onChange={(event) => patch({ assigneeId: event.target.value || null })}
              >
                <option value="">Nobody in particular</option>
                {form.assigneeId && assigneeMissing && (
                  <option value={form.assigneeId}>Someone no longer in the list</option>
                )}
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="space-y-4">
            <TagInput
              label="Words that call a person"
              hint="When a DM has one of these, auto replies stop in that chat."
              values={form.handoverKeywords}
              onChange={(handoverKeywords) => patch({ handoverKeywords })}
              max={INBOX_AUTO_KEYWORDS_MAX}
              maxLength={INBOX_AUTO_KEYWORD_LENGTH_MAX}
              placeholder="team"
              addOnBlur
              disabled={!canEdit}
            />
            <Field label="What they get then">
              <CountedTextarea
                value={form.handoverMessage}
                maxLength={INBOX_AUTO_DM_MAX}
                onChange={(event) => patch({ handoverMessage: event.target.value })}
              />
            </Field>
            <Field
              label="Line under the first automatic message"
              hint="Tells people that this is automatic. Leave it empty for no line."
            >
              <CountedTextarea
                value={form.signature}
                maxLength={INBOX_AUTO_SIGNATURE_MAX}
                className="min-h-16"
                onChange={(event) => patch({ signature: event.target.value })}
              />
            </Field>
          </div>
        </fieldset>
        {error && (
          <div className="mt-4">
            <ErrorLine>{error}</ErrorLine>
          </div>
        )}
        {canEdit && (
          <div className="mt-5 flex items-center gap-3">
            <Button type="submit" disabled={!dirty || state === 'saving'}>
              {state === 'saving' ? 'Saving…' : 'Save settings'}
            </Button>
            <p role="status" className="text-muted-foreground text-sm">
              {state === 'saved' ? 'Saved' : dirty && 'Not saved yet'}
            </p>
          </div>
        )}
      </form>
    </Card>
  );
}
