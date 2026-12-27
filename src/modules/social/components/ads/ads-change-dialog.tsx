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
import {
  changeGoogleAdsBudget,
  excludeGoogleAdsTerm,
  setGoogleAdsStatus,
} from '../../hooks/use-google-ads';
import type { GoogleAdsExcludeMatch } from '../../types/google-ads';
import type { AdsPlatform } from './ads-change-log';
import { shortMoney } from './ads-extra-columns';

type EntityKind = 'campaign' | 'adset' | 'ad';
const KIND_WORDS: Record<EntityKind, [one: string, many: string]> = {
  campaign: ['campaign', 'campaigns'],
  adset: ['ad set', 'ad sets'],
  ad: ['ad', 'ads'],
};

const kindWords = (kind: EntityKind, platform: AdsPlatform) =>
  platform === 'google' && kind === 'adset' ? ['ad group', 'ad groups'] : KIND_WORDS[kind];

const SELECT = 'border-border bg-surface mt-1 h-9 w-full rounded-lg border px-3 text-sm';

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
  | (Entity & { type: 'duplicate' })
  /** Google only: a search term as a negative keyword. */
  | {
      type: 'exclude';
      term: string;
      /** The term is one of the keywords already. */
      isKeyword: boolean;
      campaign: { id: string; name: string };
      adGroup: { id: string; name: string };
    };

/** What a new daily budget means in money, or why it can't be saved. */
export function budgetChangeText(
  current: number,
  next: number | null,
  currency: string,
  platform: AdsPlatform = 'meta'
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
      ...(platform === 'meta' && Math.abs(next - current) / current > ADS_LEARNING_BUDGET_CHANGE
        ? ['Above 20%: Meta may start learning again.']
        : []),
      `This changes real spend in ${platform === 'google' ? 'Google Ads' : 'Meta'}.`,
    ],
    problem: null,
  };
}

/** The words of the question before something is paused or switched on. */
export function statusChangeText(
  change: Extract<AdsChange, { type: 'status' }>,
  platform: AdsPlatform = 'meta'
) {
  const [one, many] = kindWords(change.kind, platform);
  const what = change.ids.length === 1 ? `this ${one}` : `${change.ids.length} ${many}`;
  return change.status === 'PAUSED'
    ? { title: `Pause ${what}?`, line: 'No new spend until you turn it on again.', button: 'Pause' }
    : { title: `Turn on ${what}?`, line: 'This starts spending again.', button: 'Turn on' };
}

/** What an excluded search term means for the ads. */
export function excludeText(
  change: Extract<AdsChange, { type: 'exclude' }>,
  level: 'campaign' | 'ad_group',
  match: GoogleAdsExcludeMatch
): string[] {
  const where = level === 'campaign' ? change.campaign.name : change.adGroup.name;
  return [
    match === 'EXACT'
      ? `Ads in ${where} no longer show when somebody searches exactly this.`
      : `Ads in ${where} no longer show for any search with these words in this order.`,
    ...(change.isKeyword ? ['This is also one of your keywords. Excluding it can stop it.'] : []),
    'To undo it, remove the negative keyword in Google Ads.',
  ];
}

/** Does one change in Meta or Google; the text it gives is what the page says afterwards. */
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
 * The question before every change in Meta or Google. Mount it when a change is chosen: it starts empty each
 * time, with its own request id for a copy.
 */
export function AdsChangeDialog({
  change,
  accountId,
  currency,
  onRun,
  onClose,
  platform = 'meta',
}: {
  change: AdsChange;
  accountId: string;
  currency: string;
  /** The page runs it, so it still hears the result when this dialog is closed meanwhile. */
  onRun: AdsChangeRunner;
  onClose: () => void;
  /** On Google: pause, turn on, the budget of a campaign and an excluded search term. */
  platform?: AdsPlatform;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [text, setText] = useState(
    change.type === 'budget' ? String(change.current) : change.type === 'rename' ? change.name : ''
  );
  const [level, setLevel] = useState<'campaign' | 'ad_group'>('ad_group');
  const [match, setMatch] = useState<GoogleAdsExcludeMatch>('EXACT');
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
      setError(failure instanceof Error ? failure.message : 'Could not make this change');
      setBusy(false);
    }
  }

  let title: string;
  let button: string;
  let body: ReactNode;
  let ready = true;
  let run: () => Promise<string>;

  if (change.type === 'status') {
    const words = statusChangeText(change, platform);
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
    run = async () => {
      if (platform === 'google') {
        // One at a time on Google: the panel has no bulk choice.
        const { kind, ids, status } = change;
        await setGoogleAdsStatus(accountId, { kind, id: ids[0], status, confirm: true });
        return statusResultText(status, { updated: [ids[0]], failed: [] });
      }
      return statusResultText(
        change.status,
        await setAdsEntityStatus(accountId, change.kind, change.ids, change.status, true)
      );
    };
  } else if (change.type === 'budget') {
    const next = typedNumber(text);
    const { lines, problem } = budgetChangeText(change.current, next, currency, platform);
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
      const { kind, id, current } = change;
      const body = { id, amount: next!, expectedCurrent: current, confirm: true } as const;
      if (platform === 'google') await changeGoogleAdsBudget(accountId, body);
      else await changeAdsBudget(accountId, { kind, ...body });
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
  } else if (change.type === 'exclude') {
    title = 'Exclude this search term?';
    button = 'Exclude';
    body = (
      <>
        <p className="text-sm font-medium break-words">{change.term}</p>
        <label className="block text-sm">
          Where
          <select
            value={level}
            onChange={(event) => setLevel(event.target.value as typeof level)}
            className={SELECT}
          >
            <option value="ad_group">Only the ad group {change.adGroup.name}</option>
            <option value="campaign">The whole campaign {change.campaign.name}</option>
          </select>
        </label>
        <label className="block text-sm">
          Which searches
          <select
            value={match}
            onChange={(event) => setMatch(event.target.value as GoogleAdsExcludeMatch)}
            className={SELECT}
          >
            <option value="EXACT">Exactly this search</option>
            <option value="PHRASE">Every search with this phrase in it</option>
          </select>
        </label>
        {excludeText(change, level, match).map((line) => (
          <p key={line} className="text-sm">
            {line}
          </p>
        ))}
      </>
    );
    run = async () => {
      await excludeGoogleAdsTerm(accountId, {
        level,
        id: level === 'campaign' ? change.campaign.id : change.adGroup.id,
        term: change.term,
        matchType: match,
        confirm: true,
      });
      return `Excluded "${change.term}". The table shows it after Google has updated its report.`;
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
