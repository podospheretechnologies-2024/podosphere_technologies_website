'use client';

import { ExternalLink, Info, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  OWN_VERSION_START,
  REELS_HONEST_LINE,
  TREND_HIDDEN_DAYS,
  trendAgeLabel,
} from '../../config/trends';
import { useTrendReels } from '../../hooks/use-trends';
import {
  addTrendAccount,
  errorText,
  makeOwnVersion,
  removeTrendAccount,
  shortNumber,
  trendDateLabel,
  trendTimeLabel,
} from '../../lib/trends.client';
import type { OwnVersion, TrendAccount, TrendReel } from '../../types/trend-reels';
import { Empty, ErrorLine, Panel, Pill } from '../growth/growth-ui';
import { TrendDraftDialog } from './trend-draft-dialog';
import { TrendPicture } from './trend-picture';

const SHOWN_AT_FIRST = 12;
const ALL = 'all';

interface TrendReelsProps {
  clientId: string;
  canDraft: boolean;
}

/** Reels of the accounts this client follows, best against their own usual first. */
export function TrendReels({ clientId, canDraft }: TrendReelsProps) {
  const [older, setOlder] = useState(false);
  const [accountId, setAccountId] = useState(ALL);
  const [showAll, setShowAll] = useState(false);
  const [version, setVersion] = useState<OwnVersion | null>(null);
  const { data, error, mutate } = useTrendReels(clientId, older);

  if (!data) {
    return error ? <ErrorLine error={errorText(error)} /> : <Empty>Loading reels…</Empty>;
  }

  const withReels = data.accounts.filter(({ id }) =>
    data.reels.some((reel) => reel.accountId === id)
  );
  // An account that was removed must not leave an empty list behind.
  const chosen = withReels.some((account) => account.id === accountId) ? accountId : ALL;
  const reels = data.reels.filter((reel) => chosen === ALL || reel.accountId === chosen);
  const shown = showAll ? reels : reels.slice(0, SHOWN_AT_FIRST);

  return (
    <div className="space-y-5">
      <p className="border-border bg-surface text-muted-foreground flex items-start gap-2 rounded-xl border px-4 py-3 text-sm">
        <Info aria-hidden className="text-primary mt-0.5 size-4 shrink-0" />
        <span>{REELS_HONEST_LINE}</span>
      </p>
      <Accounts
        clientId={clientId}
        accounts={data.accounts}
        canRead={data.canRead}
        canDraft={canDraft}
        onChanged={() => mutate()}
      />

      {data.accounts.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {withReels.length > 1 && (
              <SegmentedControl
                label="Account"
                options={[
                  { value: ALL, label: 'All accounts' },
                  ...withReels.map(({ id, handle }) => ({ value: id, label: `@${handle}` })),
                ]}
                value={chosen}
                onChange={setAccountId}
              />
            )}
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={older}
                onChange={(event) => setOlder(event.target.checked)}
                className="accent-primary size-4"
              />
              Show those over {TREND_HIDDEN_DAYS} days old
            </label>
          </div>
          {error && <ErrorLine error={errorText(error)} />}
          {reels.length === 0 ? (
            <Empty>
              No reel of the last {older ? '90' : TREND_HIDDEN_DAYS} days yet. The accounts are read
              once a day.
            </Empty>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((reel) => (
                <ReelCard
                  key={`${reel.accountId}:${reel.id}`}
                  clientId={clientId}
                  reel={reel}
                  canDraft={canDraft}
                  aiReady={data.aiReady}
                  onMade={setVersion}
                />
              ))}
            </ul>
          )}
          {reels.length > shown.length && (
            <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
              Show all {reels.length}
            </Button>
          )}
          <p className="text-muted-foreground text-xs">
            From Instagram, read once a day. “Usual” is the middle of the likes and comments on the
            other posts of the same account from the last 90 days. Views have paid ones in them and
            are not part of that sum.
          </p>
        </>
      )}

      <TrendDraftDialog
        key={version ? `${version.item.id}:${version.idea?.id}` : 'closed'}
        open={version !== null}
        clientId={clientId}
        source={
          version && {
            item: { id: version.item.id, title: version.item.title, kind: 'FORMAT' },
            idea: version.idea,
            startText: OWN_VERSION_START,
            note: <VersionNote version={version} />,
          }
        }
        onClose={() => setVersion(null)}
        onMade={() => undefined}
      />
    </div>
  );
}

/** What to look at in the original, for whoever writes and films it. */
function VersionNote({ version: { item, idea } }: { version: OwnVersion }) {
  return (
    <div className="border-border bg-surface-muted space-y-1 rounded-lg border px-3 py-2 text-sm">
      {idea ? (
        <>
          <p>
            <span className="font-medium">Opening line:</span> {idea.hook}
          </p>
          <p>{idea.why}</p>
          <p className="text-muted-foreground text-xs">
            Written by AI from the text and numbers of the reel; it did not see the video. Check
            every fact.
          </p>
        </>
      ) : (
        <>
          <p className="font-medium">Format: reel</p>
          {item.detail && <p>Its numbers: {item.detail}</p>}
          <p>
            Watch how it opens, how long it is and how it ends. Then write your own for this client.
            The draft stays on hold until the [HOLD] part is gone.
          </p>
        </>
      )}
      <a
        href={item.link}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary inline-block hover:underline"
      >
        Watch the original of {item.sourceName} on Instagram
        <ExternalLink aria-hidden className="ml-1 inline size-3.5" />
      </a>
    </div>
  );
}

interface AccountsProps {
  clientId: string;
  accounts: readonly TrendAccount[];
  canRead: boolean;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

function Accounts({ clientId, accounts, canRead, canDraft, onChanged }: AccountsProps) {
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(work: () => Promise<{ note: string | null } | void>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const answer = await work();
      setNote(answer?.note ?? null);
      await onChanged();
    } catch (workError) {
      setError(errorText(workError));
    }
    setBusy(false);
  }

  function remove({ id, handle }: TrendAccount) {
    const question = `Stop following @${handle}? Its numbers on the Instagram & Facebook page go too.`;
    if (window.confirm(question)) void run(() => removeTrendAccount(clientId, id));
  }

  return (
    <Panel title="Accounts you follow">
      {accounts.length === 0 && (
        <Empty>
          None yet. Add business or creator accounts in this client’s line of work. Their reels come
          here and are read again every day.
        </Empty>
      )}
      {accounts.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {accounts.map((account) => (
            <li
              key={account.id}
              className="border-border flex max-w-full items-start gap-2 rounded-lg border px-3 py-1.5 text-sm"
            >
              <div className="min-w-0">
                <a
                  href={`https://www.instagram.com/${encodeURIComponent(account.handle)}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium break-all hover:underline"
                >
                  @{account.handle}
                </a>
                <span
                  className={
                    account.problem
                      ? 'text-danger block max-w-sm text-xs'
                      : 'text-muted-foreground block text-xs'
                  }
                >
                  {account.problem ??
                    (account.readAt
                      ? `Numbers of ${trendTimeLabel(account.readAt)}`
                      : 'Read for the first time tonight')}
                </span>
              </div>
              {canDraft && (
                <button
                  type="button"
                  aria-label={`Stop following @${account.handle}`}
                  disabled={busy}
                  onClick={() => remove(account)}
                  className="text-muted-foreground hover:text-danger -mr-1 p-1"
                >
                  <X aria-hidden className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canRead && (
        <p className="text-warning text-sm">
          Connect one Instagram business or creator account first. Instagram shows other accounts
          only through a connected one.
        </p>
      )}
      {canDraft && canRead && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const answer = await addTrendAccount(clientId, username);
              setUsername('');
              return answer;
            });
          }}
        >
          <Input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            aria-label="Instagram name"
            placeholder="@brandname"
            autoCapitalize="none"
            spellCheck={false}
            className="min-w-0 flex-1 sm:max-w-64"
          />
          <Button type="submit" size="sm" disabled={busy || !username.trim()}>
            {busy ? 'Reading…' : 'Follow'}
          </Button>
        </form>
      )}
      <ErrorLine error={error} />
      {note && (
        <p role="status" className="text-muted-foreground text-sm">
          {note}
        </p>
      )}
    </Panel>
  );
}

interface ReelCardProps {
  clientId: string;
  reel: TrendReel;
  canDraft: boolean;
  aiReady: boolean;
  onMade: (version: OwnVersion) => void;
}

function ReelCard({ clientId, reel, canDraft, aiReady, onMade }: ReelCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function make(ai: boolean) {
    setBusy(true);
    setError(null);
    try {
      onMade(await makeOwnVersion(clientId, { accountId: reel.accountId, reelId: reel.id, ai }));
    } catch (makeError) {
      setError(errorText(makeError));
    }
    setBusy(false);
  }

  const numbers = [
    ...(reel.views === null ? [] : [`${shortNumber(reel.views)} views`]),
    reel.likes === null ? 'likes hidden' : `${shortNumber(reel.likes)} likes`,
    `${shortNumber(reel.comments)} comments`,
  ];
  return (
    <li className="border-border bg-surface flex gap-3 rounded-xl border p-3">
      <a
        href={reel.link}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open the reel of @${reel.handle} on Instagram`}
        className="shrink-0"
      >
        <TrendPicture url={reel.thumbnailUrl} className="h-36 w-20" />
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {reel.multiple !== null && (
            <Pill tone={reel.multiple >= 2 ? 'good' : 'muted'}>{reel.multiple}x their usual</Pill>
          )}
          {reel.isSensitive && <Pill tone="bad">Sensitive news</Pill>}
        </div>
        <p className="line-clamp-2 text-sm font-medium break-words">
          {reel.text ?? 'Reel without a text'}
        </p>
        <p className="text-sm">{numbers.join(' · ')}</p>
        <p className="text-muted-foreground text-xs break-words">
          @{reel.handle} on Instagram · {trendDateLabel(reel.date)} · {trendAgeLabel(reel.ageDays)}
        </p>
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {canDraft && (
            <Button
              size="sm"
              variant={aiReady ? 'ai' : 'secondary'}
              disabled={busy}
              onClick={() => void make(true)}
            >
              {aiReady && <Sparkles aria-hidden className="size-4" />}
              {busy ? 'Working…' : 'Make our own version'}
            </Button>
          )}
          {canDraft && aiReady && error && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void make(false)}>
              Write it myself
            </Button>
          )}
        </div>
        <ErrorLine error={error} />
      </div>
    </li>
  );
}
