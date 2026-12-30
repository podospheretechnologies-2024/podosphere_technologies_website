'use client';

import { X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import {
  ASSIGN_CHANNEL_LABELS,
  ASSIGN_CHANNELS,
  ASSIGN_COUNTRIES_MAX,
  ASSIGN_RULE_NAME_MAX,
  ASSIGN_WORD_LENGTH_MAX,
  ASSIGN_WORDS_MAX,
  type AssignChannel,
} from '../../config/chat-assign';
import { COUNTRY_CODES } from '../../config/dial-codes';
import { saveChatAssignRule } from '../../lib/chat-assign.client';
import { countryName } from '../../lib/countries';
import { errorText } from '../../lib/inbox.client';
import type { ChatAssignRuleInput, ChatAssignRuleItem } from '../../types/chat-assign';
import { ErrorLine, Field, Select } from '../inbox/inbox-fields';
import { TagInput } from '../inbox/tag-input';
import { ToggleList, type ToggleOption } from './toggle-list';

const CHANNEL_OPTIONS = ASSIGN_CHANNELS.map((id) => ({ id, label: ASSIGN_CHANNEL_LABELS[id] }));
const COUNTRIES = COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
  a.name.localeCompare(b.name)
);
const NEW_RULE: ChatAssignRuleInput = {
  name: '',
  active: true,
  channels: [],
  countries: [],
  productWords: [],
  memberIds: [],
};

interface DialogProps {
  clientId: string;
  people: ToggleOption[];
  editing: ChatAssignRuleItem | 'new' | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function ChatAssignRuleDialog(props: DialogProps) {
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
  people,
  editing,
  onClose,
  onSaved,
}: DialogProps & { editing: ChatAssignRuleItem | 'new' }) {
  const { id, ...initial } = editing === 'new' ? { id: undefined, ...NEW_RULE } : editing;
  const [form, setForm] = useState<ChatAssignRuleInput>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (partial: Partial<ChatAssignRuleInput>) =>
    setForm((current) => ({ ...current, ...partial }));

  async function submit() {
    if (form.memberIds.length === 0) {
      setError('Pick at least one person');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveChatAssignRule(clientId, form, id);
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
      <p className="text-muted-foreground text-sm">
        A chat or lead has to fit everything you fill in. Leave a part empty for “any”.
      </p>
      <Field label="Name of the rule">
        <Input
          value={form.name}
          maxLength={ASSIGN_RULE_NAME_MAX}
          required
          placeholder="Exports"
          onChange={(event) => patch({ name: event.target.value })}
        />
      </Field>
      <ToggleList
        label="Where from"
        options={CHANNEL_OPTIONS}
        selected={form.channels}
        onChange={(channels) => patch({ channels: channels as AssignChannel[] })}
      />
      <CountryPicker
        selected={form.countries}
        onChange={(countries) => patch({ countries })}
      />
      <TagInput
        label="Words about the product"
        hint="One of them in the ad, the form, the answers or the message is enough. Whole words only: “ring” also takes “rings”, not “during”."
        values={form.productWords}
        onChange={(productWords) => patch({ productWords })}
        max={ASSIGN_WORDS_MAX}
        maxLength={ASSIGN_WORD_LENGTH_MAX}
        placeholder="sofa"
        addOnBlur
      />
      <ToggleList
        label="Team"
        hint={
          people.length > 0
            ? 'They take turns.'
            : 'Nobody has the “Inbox” or “Leads” right on this client yet.'
        }
        options={people}
        selected={form.memberIds}
        onChange={(memberIds) => patch({ memberIds })}
      />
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

function CountryPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (codes: string[]) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Field
        label="Countries"
        hint="Read from the phone number, or from the country asked in a lead form. Instagram, Facebook and website chats do not tell the country."
      >
        <Select
          value=""
          disabled={selected.length >= ASSIGN_COUNTRIES_MAX}
          onChange={(event) => event.target.value && onChange([...selected, event.target.value])}
        >
          <option value="">Add a country…</option>
          {COUNTRIES.filter(({ code }) => !selected.includes(code)).map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
      </Field>
      {selected.length > 0 && (
        <ul aria-label="Picked countries" className="flex flex-wrap gap-1.5">
          {selected.map((code) => (
            <li
              key={code}
              className="bg-surface-muted flex items-center gap-1 rounded-md py-0.5 pr-1 pl-2 text-xs"
            >
              {countryName(code)}
              <button
                type="button"
                aria-label={`Remove ${countryName(code)}`}
                onClick={() => onChange(selected.filter((item) => item !== code))}
                className="text-muted-foreground hover:text-foreground rounded p-1"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
