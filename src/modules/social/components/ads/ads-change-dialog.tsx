'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { typedNumber } from '@/shared/components/ui/number-field';
import {
  ADS_LEARNING_BUDGET_CHANGE,
  ADS_MAX_BUDGET_INCREASE,
  budgetAmountHint,
  toMetaMinorUnits,
} from '../../config/ads';
import {
  changeAdsBudget,
  duplicateAdsEntity,
  renameAdsEntity,
  setAdsEntityStatus,
} from '../../hooks/use-ads';
import { shortMoney } from './ads-extra-columns';

type EntityKind = 'campaign' | 'adset' | 'ad';
const KIND_WORDS: Record<EntityKind, [one: string, many: string]> = {
  campaign: ['campaign', 'campaigns'],
  adset: ['ad set', 'ad sets'],
  ad: ['ad', 'ads'],
};

interface Entity {
  kind: EntityKind;
  id: string;
  name: string;
}

export type AdsChange =
  | {
      type: 'status';
      kind: EntityKind;
      ids: string[];
      names: string[];
      status: 'ACTIVE' | 'PAUSED';
    }
  | (Entity & { type: 'budget'; kind: 'campaign' | 'adset'; current: number })
  | (Entity & { type: 'rename' })
  | (Entity & { type: 'duplicate' });

/** What a new daily budget means in money, or why it can't be saved. */
export function budgetChangeText(
  current: number,
  next: number | null,
  currency: string
): { lines: string[]; problem: string | null } {
  const money = (value: number) => shortMoney(value, currency);
  const none = (problem: string | null) => ({ lines: [], problem });
  if (next === null) return none(null);
  if (toMetaMinorUnits(next, currency) === null) {
    return none(budgetAmountHint(currency));
  }
  if (next === current) return none(null);
  const highest = current * (1 + ADS_MAX_BUDGET_INCREASE);
  if (next > highest) {
    return none(`A daily budget can at most double within 24 hours: up to ${money(highest)}.`);
  }
  const month = money(Math.abs(next - current) * 30);
  return {
    lines: [
      `Now ${money(current)} a day. New ${money(next)} a day.`,
      `That is up to ${month} ${next > current ? 'more' : 'less'} over 30 days.`,
      ...(Math.abs(next - current) / current > ADS_LEARNING_BUDGET_CHANGE
        ? ['Above 20%: Meta may start learning again.']
        : []),
      'This changes real spend in Meta.',
    ],
    problem: null,
  };
}

/** The words of the question before something is paused or switched on. */
export function statusChangeText(change: Extract<AdsChange, { type: 'status' }>) {
  const [one, many] = KIND_WORDS[change.kind];
  const what = change.ids.length === 1 ? `this ${one}` : `${change.ids.length} ${many}`;
  return change.status === 'PAUSED'
    ? { title: `Pause ${what}?`, line: 'No new spend until you turn it on again.', button: 'Pause' }
    : { title: `Turn on ${what}?`, line: 'This starts spending again.', button: 'Turn on' };
}

/** Does one change in Meta; the text it gives is what the page says afterwards. */
export type AdsChangeRunner = (work: () => Promise<string>) => Promise<void>;

/** "Paused 2 items.", or how many went through and why the first other one did not. */
export function statusResultText(
  status: 'ACTIVE' | 'PAUSED',
  { updated, failed }: { updated: string[]; failed: { id: string; error: string }[] }
): string {
  const items = (count: number) => `${count} item${count === 1 ? '' : 's'}`;
  const done = `${status === 'PAUSED' ? 'Paused' : 'Turned on'} ${items(updated.length)}.`;
  return failed.length ? `${done} ${items(failed.length)} not changed: ${failed[0].error}` : done;
}

/**
 * The question before every change in Meta. Mount it when a change is chosen: it starts empty each
 * time, with its own request id for a copy.
 */
export function AdsChangeDialog({
  change,
  accountId,
  currency,
  onRun,
  onClose,
}: {
  change: AdsChange;
  accountId: string;
  currency: string;
  /** The page runs it, so it still hears the result when this dialog is closed meanwhile. */
  onRun: AdsChangeRunner;
  onClose: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [text, setText] = useState(
    change.type === 'budget' ? String(change.current) : change.type === 'rename' ? change.name : ''
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function save(run: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onRun(run);
      // Closed meanwhile: `onClose` would now close the dialog of another change.
      if (mounted.current) onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change this in Meta');
      setBusy(false);
    }
  }

  let title: string;
  let button: string;
  let body: ReactNode;
  let ready = true;
  let run: () => Promise<string>;

  if (change.type === 'status') {
    const words = statusChangeText(change);
    title = words.title;
    button = words.button;
    body = (
      <>
        <ul className="max-h-48 overflow-y-auto text-sm font-medium">
          {change.names.map((name, index) => (
            <li key={index} className="break-words">
              {name}
            </li>
          ))}
        </ul>
        <p className="text-sm">{words.line}</p>
      </>
    );
    run = async () =>
      statusResultText(
        change.status,
        await setAdsEntityStatus(accountId, change.kind, change.ids, change.status, true)
      );
  } else if (change.type === 'budget') {
    const next = typedNumber(text);
    const { lines, problem } = budgetChangeText(change.current, next, currency);
    title = 'Change daily budget';
    button = 'Change budget';
    ready = lines.length > 0;
    body = (
      <>
        <p className="text-sm font-medium break-words">{change.name}</p>
        <label className="block text-sm">
          New daily budget ({currency})
          <Input
            type="number"
            min={0}
            step="any"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="mt-1"
          />
        </label>
        {problem && <p className="text-danger text-sm">{problem}</p>}
        {lines.map((line) => (
          <p key={line} className="text-sm">
            {line}
          </p>
        ))}
      </>
    );
    run = async () => {
      await changeAdsBudget(accountId, {
        kind: change.kind,
        id: change.id,
        amount: next!,
        expectedCurrent: change.current,
        confirm: true,
      });
      return `Daily budget of ${change.name} is ${shortMoney(next!, currency)} now.`;
    };
  } else if (change.type === 'rename') {
    const name = text.trim();
    title = `Rename this ${KIND_WORDS[change.kind][0]}`;
    button = 'Rename';
    ready = name.length > 0 && name !== change.name;
    body = (
      <label className="block text-sm">
        Name
        <Input
          value={text}
          maxLength={200}
          onChange={(event) => setText(event.target.value)}
          className="mt-1"
        />
      </label>
    );
    run = async () => {
      await renameAdsEntity(accountId, { kind: change.kind, id: change.id, name, confirm: true });
      return `Renamed to ${name}.`;
    };
  } else {
    title = `Copy this ${KIND_WORDS[change.kind][0]}?`;
    button = 'Create paused copy';
    body = (
      <>
        <p className="text-sm font-medium break-words">{change.name}</p>
        <p className="text-sm">
          The copy and everything in it is paused. Nothing is spent until its campaign, ad set and
          ad are all turned on.
        </p>
      </>
    );
    run = async () => {
      const { note } = await duplicateAdsEntity(accountId, {
        kind: change.kind,
        id: change.id,
        requestId,
        confirm: true,
      });
      return `Made a paused copy of ${change.name}. You find it under Paused.${note ? ` ${note}` : ''}`;
    };
  }

  return (
    <Modal open title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {body}
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save(run)} disabled={busy || !ready}>
            {busy ? 'Working…' : button}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
