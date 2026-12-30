'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import {
  INBOX_AUTO_KEYWORD_LENGTH_MAX,
  INBOX_AUTO_KEYWORDS_MAX,
  INBOX_AUTO_SOURCES,
  INBOX_AUTO_TRIGGERS,
  INBOX_AUTO_WHEN,
  type InboxAutoSource,
  type InboxAutoTrigger,
  type InboxAutoWhen,
  type InboxPlatform,
} from '../../config/inbox';
import {
  autoRuleProblem,
  cleanAutoRule,
  errorText,
  INBOX_AUTO_NAME_MAX,
  limitToPost,
  newAutoRule,
  saveInboxAutoRule,
} from '../../lib/inbox.client';
import type { InboxAutoPost, InboxAutoRuleItem, SaveInboxAutoRuleInput } from '../../types/inbox';
import { AutoPostPicker } from './auto-post-picker';
import { AutoRuleAnswer } from './auto-rule-answer';
import { SOURCE_LABELS, TRIGGER_LABELS, WHEN_LABELS } from './auto-rule-summary';
import { ErrorLine, Field, Select } from './inbox-fields';
import { TagInput } from './tag-input';

const PRIORITY_MAX = 10_000;

interface DialogProps {
  clientId: string;
  posts: InboxAutoPost[];
  editing: InboxAutoRuleItem | 'new' | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function AutoRuleDialog(props: DialogProps) {
  const { editing, onClose } = props;
  return (
    <Modal
      open={editing !== null}
      title={editing === 'new' ? 'Add rule' : 'Edit rule'}
      size="lg"
      onClose={onClose}
    >
      {editing && <RuleForm {...props} editing={editing} />}
    </Modal>
  );
}

function RuleForm({
  clientId,
  posts,
  editing,
  onClose,
  onSaved,
}: DialogProps & { editing: InboxAutoRuleItem | 'new' }) {
  const { id, ...initial } = editing === 'new' ? { id: undefined, ...newAutoRule() } : editing;
  const [form, setForm] = useState<SaveInboxAutoRuleInput>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function patch(partial: Partial<SaveInboxAutoRuleInput>) {
    setForm((current) => ({ ...current, ...partial }));
  }

  async function submit() {
    const problem = autoRuleProblem(form);
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await saveInboxAutoRule(clientId, cleanAutoRule(form), id);
      await onSaved();
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="Name" hint="Only your team sees this.">
        <Input
          value={form.name}
          maxLength={INBOX_AUTO_NAME_MAX}
          placeholder="Price question"
          onChange={(event) => patch({ name: event.target.value })}
        />
      </Field>

      <Field
        label="What starts it"
        hint={
          form.trigger === 'any'
            ? 'Used when no other rule fits. Comments with only an emoji or a short “nice” get no answer.'
            : form.trigger === 'first_message' && 'The first DM a person sends to this account.'
        }
      >
        <Select
          value={form.trigger}
          onChange={(event) => {
            const trigger = event.target.value as InboxAutoTrigger;
            // A first message is always a direct message.
            patch(
              trigger === 'first_message'
                ? { trigger, source: 'dm', postExternalId: null }
                : { trigger }
            );
          }}
        >
          {INBOX_AUTO_TRIGGERS.map((trigger) => (
            <option key={trigger} value={trigger}>
              {TRIGGER_LABELS[trigger]}
            </option>
          ))}
        </Select>
      </Field>
      {form.trigger === 'keyword' && (
        <TagInput
          label="Words"
          hint="Press Enter after each one. Whole words count, in any language. Capitals, accents and a # do not matter."
          values={form.keywords}
          onChange={(keywords) => patch({ keywords })}
          max={INBOX_AUTO_KEYWORDS_MAX}
          maxLength={INBOX_AUTO_KEYWORD_LENGTH_MAX}
          placeholder="price"
          addOnBlur
        />
      )}

      {form.source !== 'dm' && (
        <AutoPostPicker
          posts={posts}
          value={form.postExternalId}
          onChange={(post) => patch(limitToPost(post))}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Where">
          <Select
            value={form.source}
            disabled={form.trigger === 'first_message' || form.postExternalId !== null}
            onChange={(event) => patch({ source: event.target.value as InboxAutoSource })}
          >
            {INBOX_AUTO_SOURCES.map((source) => (
              <option key={source} value={source}>
                {SOURCE_LABELS[source]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Platform">
          <Select
            value={form.platform ?? ''}
            disabled={form.postExternalId !== null}
            onChange={(event) =>
              patch({ platform: (event.target.value || null) as InboxPlatform | null })
            }
          >
            <option value="">Instagram and Facebook</option>
            <option value="instagram">Instagram only</option>
            <option value="facebook">Facebook only</option>
          </Select>
        </Field>
        <Field label="When">
          <Select
            value={form.when}
            onChange={(event) => patch({ when: event.target.value as InboxAutoWhen })}
          >
            {INBOX_AUTO_WHEN.map((when) => (
              <option key={when} value={when}>
                {WHEN_LABELS[when]}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <AutoRuleAnswer form={form} patch={patch} />

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.handOver}
          onChange={(event) => patch({ handOver: event.target.checked })}
          className="accent-primary mt-0.5 size-4 shrink-0"
        />
        <span>
          Then a person takes over
          <span className="text-muted-foreground block text-xs">
            Auto replies stop in that chat until someone turns them back on.
          </span>
        </span>
      </label>
      <Field
        label="Order"
        hint="If two rules of the same kind fit, the lower number answers."
        className="max-w-xs"
      >
        <Input
          type="number"
          min={0}
          max={PRIORITY_MAX}
          step={1}
          required
          value={Number.isNaN(form.priority) ? '' : form.priority}
          onChange={(event) => patch({ priority: event.target.valueAsNumber })}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.active}
          onChange={(event) => patch({ active: event.target.checked })}
          className="accent-primary size-4"
        />
        Rule is on
      </label>

      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save rule'}
        </Button>
      </div>
    </form>
  );
}
