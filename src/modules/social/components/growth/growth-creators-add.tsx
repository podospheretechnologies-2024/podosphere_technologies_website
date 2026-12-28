'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { CREATOR_DEALS, CREATOR_STAGES } from '../../config/creators';
import type { CreatorSearchHit } from '../../types/creators';
import { useAction } from './creators-shared';
import { growthCall, useGrowth } from './growth-api';
import { Empty, ErrorLine, Field, selectClass } from './growth-ui';

const MODES = [
  { value: 'new', label: 'New creator' },
  { value: 'existing', label: 'Add existing creator' },
] as const;
type Mode = (typeof MODES)[number]['value'];

const EMPTY = { name: '', instagram: '', title: '', dealType: 'paid', stage: 'to_contact' };

const profiles = ({ instagram, youtube, otherHandle }: CreatorSearchHit) =>
  [instagram && `@${instagram}`, youtube, otherHandle].filter(Boolean).join(' · ');

function PickCreator({
  picked,
  onPick,
}: {
  picked: CreatorSearchHit | null;
  onPick: (creator: CreatorSearchHit | null) => void;
}) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const { data, error, isLoading } = useGrowth<{ creators: CreatorSearchHit[] }>(
    query ? `/creators/search?q=${encodeURIComponent(query)}` : null
  );
  const search = () => {
    if (text.trim().length >= 2) setQuery(text.trim());
  };
  if (picked) {
    return (
      <div className="bg-surface-muted flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm">
        <span className="min-w-0 break-words">
          <b>{picked.name}</b> {profiles(picked)}
        </span>
        <Button size="sm" variant="ghost" onClick={() => onPick(null)}>
          Change
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="grow">
          <Field label="Name or profile">
            <Input
              value={text}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                search();
              }}
            />
          </Field>
        </div>
        <Button variant="secondary" disabled={text.trim().length < 2} onClick={search}>
          Search
        </Button>
      </div>
      <ErrorLine error={error?.message ?? null} />
      {isLoading && <Empty>Searching…</Empty>}
      {data?.creators.length === 0 && (
        <Empty>Nobody by that name. Add them as a new creator.</Empty>
      )}
      <ul className="flex flex-col gap-1">
        {data?.creators.map((creator) => (
          <li key={creator.id}>
            <button
              type="button"
              onClick={() => onPick(creator)}
              className="border-border hover:bg-surface-muted w-full rounded-lg border px-3 py-2 text-left text-sm break-words"
            >
              <b>{creator.name}</b>{' '}
              <span className="text-muted-foreground">{profiles(creator)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Only what is needed to start; the rest is filled in the drawer that opens next. */
export function AddCreator({
  onAdded,
  onClose,
}: {
  onAdded: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>('new');
  const [form, setForm] = useState(EMPTY);
  const [picked, setPicked] = useState<CreatorSearchHit | null>(null);
  const { isBusy, error, run } = useAction(async () => undefined);
  const set = (key: keyof typeof EMPTY, value: string) => setForm({ ...form, [key]: value });
  const isTyped = Boolean(form.name || form.instagram || form.title);

  const add = () =>
    run(async () => {
      const { name, instagram, ...collab } = form;
      const { id } = await growthCall<{ id: string }>('/creators', 'POST', {
        ...(mode === 'new' ? { creator: { name, instagram } } : { creatorId: picked!.id }),
        collab,
      });
      await onAdded(id);
    });

  return (
    <Modal
      open
      title="Add a creator"
      onClose={onClose}
      mayClose={() =>
        !isBusy && (!isTyped || window.confirm('Close without adding? What you typed is lost.'))
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <fieldset disabled={isBusy} className="flex min-w-0 flex-col gap-4">
          <SegmentedControl label="Who" options={MODES} value={mode} onChange={setMode} />
          {mode === 'new' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input
                  required
                  value={form.name}
                  maxLength={120}
                  onChange={(e) => set('name', e.target.value)}
                />
              </Field>
              <Field label="Instagram (optional)">
                <Input
                  value={form.instagram}
                  maxLength={65}
                  placeholder="@name"
                  autoCapitalize="none"
                  onChange={(e) => set('instagram', e.target.value)}
                />
              </Field>
            </div>
          ) : (
            <PickCreator picked={picked} onPick={setPicked} />
          )}
          <Field label="What is it for?">
            <Input
              required
              value={form.title}
              maxLength={160}
              placeholder="Diwali gift box reel"
              onChange={(e) => set('title', e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Deal">
              <select
                className={selectClass}
                value={form.dealType}
                onChange={(e) => set('dealType', e.target.value)}
              >
                {CREATOR_DEALS.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Stage">
              <select
                className={selectClass}
                value={form.stage}
                onChange={(e) => set('stage', e.target.value)}
              >
                {CREATOR_STAGES.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <ErrorLine error={error} />
          <Button
            type="submit"
            className="self-start"
            disabled={isBusy || (mode === 'existing' && !picked)}
          >
            {isBusy ? 'Adding…' : 'Add'}
          </Button>
        </fieldset>
      </form>
    </Modal>
  );
}
