'use client';

import { Star } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import { instantDayLabel } from '@/shared/lib/day-label';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import {
  MAX_STARS,
  REVIEW_CARD_PATH,
  REVIEW_LENGTHS,
  REVIEW_LIMITS,
  REVIEW_SOURCE_LABELS,
  REVIEW_SOURCES,
  type ReviewSource,
} from '../../../config/review-card';
import {
  claimWarning,
  firstNameOf,
  PERSONAL_LABELS,
  turnWarning,
  type ReviewWords,
} from '../../../lib/review-text';
import type { PraiseItem } from '../../../types/review-card';
import { errorText, useGrowth } from '../growth-api';
import { Empty, Field, Pill, selectClass, textareaClass } from '../growth-ui';
import { originalOf, type ReviewDraft } from './review-state';

const box = 'flex flex-col gap-2 rounded-lg border p-3 text-sm';

function PraiseList({ onPick }: { onPick: (item: PraiseItem) => void }) {
  const { data, error, isLoading, mutate } = useGrowth<{ messages: PraiseItem[] }>(
    `${REVIEW_CARD_PATH}/inbox`
  );
  if (error) {
    return (
      <p role="alert" className="text-danger text-sm">
        {errorText(error)}{' '}
        <button type="button" className="underline" onClick={() => void mutate()}>
          Try again
        </button>
      </p>
    );
  }
  if (isLoading || !data) return <Empty>Reading the inbox…</Empty>;
  if (data.messages.length === 0) {
    return (
      <Empty>
        No comment or message is labelled “praise” yet. Give a chat this label in the{' '}
        <Link href={`${SOCIAL_BASE_PATH}/inbox`} className="text-primary underline">
          Inbox
        </Link>{' '}
        and it shows up here, or paste the review.
      </Empty>
    );
  }
  return (
    <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
      {data.messages.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => onPick(item)}
            className="border-border hover:bg-surface-muted flex w-full flex-col gap-1.5 rounded-lg border p-3 text-left text-sm transition"
          >
            <span className="line-clamp-3 break-words">{item.text}</span>
            <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
              <Pill tone={item.isPrivate ? 'warn' : 'info'}>
                {item.isPrivate ? 'Private message' : 'Public comment'}
              </Pill>
              {[item.firstName, REVIEW_SOURCE_LABELS[item.source], instantDayLabel(item.date)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Rating({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (rating: number | null) => void;
}) {
  return (
    <div role="group" aria-label="Rating" className="flex h-10 flex-wrap items-center gap-1">
      {Array.from({ length: MAX_STARS }, (_, index) => index + 1).map((stars) => (
        <button
          key={stars}
          type="button"
          aria-pressed={value === stars}
          aria-label={`${stars} of ${MAX_STARS}`}
          onClick={() => onChange(stars)}
          className="hover:bg-surface-muted flex size-9 items-center justify-center rounded-lg"
        >
          <Star
            aria-hidden
            className={cn(
              'size-6',
              value && stars <= value ? 'fill-primary text-primary' : 'text-muted-foreground'
            )}
          />
        </button>
      ))}
      <button
        type="button"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
        className={cn(
          'ml-1 rounded-lg px-2.5 py-1.5 text-sm',
          value === null ? 'bg-primary/10 text-primary' : 'text-muted-foreground underline'
        )}
      >
        No rating
      </button>
    </div>
  );
}

/** What stands in the way of the words, with the buttons that solve it. */
function WordsNotice({
  words,
  draft,
  onChange,
}: {
  words: ReviewWords;
  draft: ReviewDraft;
  onChange: (change: Partial<ReviewDraft>) => void;
}) {
  const { personal, tooLong, text, isCut } = words;
  if (personal.length > 0) {
    return (
      <div role="alert" className={cn(box, 'border-danger/40 bg-danger/10')}>
        <p className="font-medium">This cannot stand on a public picture:</p>
        <ul className="list-disc pl-5">
          {personal.map((bit) => (
            <li key={bit.start} className="break-all">
              {bit.text}{' '}
              <span className="text-muted-foreground">({PERSONAL_LABELS[bit.kind]})</span>
            </li>
          ))}
        </ul>
        <div>
          <Button size="sm" onClick={() => onChange({ hidePersonal: true })}>
            Replace with “…”
          </Button>
        </div>
      </div>
    );
  }
  if (tooLong) {
    return (
      <div role="alert" className={cn(box, 'border-warning/40 bg-warning/10')}>
        <p>
          <span className="font-medium">Too long to read on a picture:</span> {text.length}{' '}
          characters, and {REVIEW_LIMITS.words} fit. Shorter keeps the start of the review, up to
          the end of a sentence where it can, with “…” behind it.
        </p>
        <div className="flex flex-wrap gap-2">
          {REVIEW_LENGTHS.map((length) => (
            <Button key={length} size="sm" onClick={() => onChange({ shortenTo: length })}>
              Show about {length} characters
            </Button>
          ))}
        </div>
      </div>
    );
  }
  if (!text || (!draft.hidePersonal && !draft.shortenTo)) return null;
  const turn = turnWarning(words);
  return (
    <div className={cn(box, 'border-border bg-surface-muted')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">What the customer wrote</p>
          <p className="text-muted-foreground max-h-60 overflow-y-auto break-words">
            {originalOf(draft)}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">On the picture</p>
          <p className="break-words">{text}</p>
        </div>
      </div>
      {turn && (
        <p role="alert" className="border-danger/40 bg-danger/10 rounded-lg border p-3 font-medium">
          {turn}
        </p>
      )}
      {isCut && <p className="font-medium">Check that the meaning is still the same.</p>}
      <div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange({ hidePersonal: false, shortenTo: null })}
        >
          Back to the whole review
        </Button>
      </div>
    </div>
  );
}

/** Step 1: the customer's words, who said them and where. */
export function WordsStep({
  draft,
  words,
  onChange,
}: {
  draft: ReviewDraft;
  words: ReviewWords;
  onChange: (change: Partial<ReviewDraft>) => void;
}) {
  const { way, picked, pasted } = draft;
  const firstName = firstNameOf(draft.name);
  const hasWords = Boolean(originalOf(draft).trim());
  const claim = hasWords ? claimWarning(words.text) : null;
  const canShorten =
    hasWords && !words.tooLong && !draft.shortenTo && words.text.length > REVIEW_LENGTHS[1] + 20;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SegmentedControl
        label="Where the review comes from"
        options={[
          { value: 'paste', label: 'Paste a review' },
          { value: 'inbox', label: 'Pick from the inbox' },
        ]}
        value={way}
        onChange={(value) => onChange({ way: value })}
      />
      {way === 'paste' && (
        <label className="flex flex-col gap-1.5">
          <span className="text-muted-foreground flex justify-between gap-3 text-xs">
            <span>Paste the review exactly as the customer wrote it</span>
            <span className="tabular-nums">{pasted.length}</span>
          </span>
          <textarea
            className={cn(textareaClass, 'min-h-28')}
            maxLength={REVIEW_LIMITS.pasted}
            value={pasted}
            onChange={(event) => onChange({ pasted: event.target.value })}
          />
        </label>
      )}
      {way === 'inbox' && (
        <p className="text-muted-foreground text-xs">
          A public comment needs the customer’s yes just like a private message: writing to a brand
          is not the same as being on its posts.
        </p>
      )}
      {way === 'inbox' && !picked && (
        <PraiseList
          onPick={(item) => onChange({ picked: item, name: item.firstName, source: item.source })}
        />
      )}
      {way === 'inbox' && picked && (
        <div className={cn(box, 'border-border')}>
          <p className="break-words">{picked.text}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={picked.isPrivate ? 'warn' : 'info'}>
              {picked.isPrivate ? 'Private message' : 'Public comment'}
            </Pill>
            <Button size="sm" variant="secondary" onClick={() => onChange({ picked: null })}>
              Pick another one
            </Button>
          </div>
        </div>
      )}
      {hasWords && <WordsNotice words={words} draft={draft} onChange={onChange} />}
      {canShorten && words.personal.length === 0 && (
        <p className="text-muted-foreground text-xs">
          Short reviews get larger letters.{' '}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => onChange({ shortenTo: REVIEW_LENGTHS[1] })}
          >
            Show about {REVIEW_LENGTHS[1]} characters
          </button>
        </p>
      )}
      {hasWords && <p className="text-sm">Check for names and addresses before you save.</p>}
      {claim && <p className="text-warning text-sm">{claim}</p>}
      {(way === 'paste' || picked) && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Field label="First name (optional)">
            <Input
              value={draft.name}
              maxLength={80}
              placeholder="Priya"
              onChange={(event) => onChange({ name: event.target.value })}
            />
            <span>
              {draft.name.trim() && firstName !== draft.name.trim()
                ? firstName
                  ? `Only “${firstName}” goes on the picture.`
                  : 'Write the first name itself, not an account name.'
                : 'Never the family name.'}
            </span>
          </Field>
          <Field label="Where they wrote it">
            <select
              className={cn(selectClass, 'w-full')}
              value={draft.source ?? ''}
              disabled={way === 'inbox'}
              onChange={(event) => onChange({ source: event.target.value as ReviewSource })}
            >
              <option value="" disabled>
                Choose
              </option>
              {REVIEW_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {REVIEW_SOURCE_LABELS[source]}
                </option>
              ))}
            </select>
            {!draft.source && <span>It stands on the picture, so it has to be right.</span>}
          </Field>
          <div className="text-muted-foreground flex flex-col gap-1 text-xs">
            Rating the customer gave
            <Rating value={draft.rating} onChange={(rating) => onChange({ rating })} />
            <span>Only if they gave one. It is shown as it is.</span>
          </div>
        </div>
      )}
    </div>
  );
}
