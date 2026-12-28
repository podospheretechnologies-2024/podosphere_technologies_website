'use client';

import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { REVIEW_CARD_PATH, REVIEW_LIMITS } from '../../../config/review-card';
import { useChannels } from '../../../hooks/use-channels';
import { usePostRights } from '../../../hooks/use-client-rights';
import { useClientScopeKey } from '../../../hooks/use-client-scope';
import { postRightsHint } from '../../../lib/post-rights';
import { reviewCaption } from '../../../lib/review-caption';
import { firstNameOf, reviewWords, reviewWordsProblem } from '../../../lib/review-text';
import type { ReviewCardsResponse, SaveReviewCardResult } from '../../../types/review-card';
import { errorText, growthCall, useGrowth } from '../growth-api';
import { Empty, ErrorLine, Field, Panel } from '../growth-ui';
import { defaultChannels, SavedDrafts, Step } from '../product-post/product-posts-tab';
import type { PickedChannels } from '../product-post/save-step';
import { CardList } from './card-list';
import { LookStep, type ReviewDesign } from './look-step';
import { PostStep, reviewDraftCount } from './post-step';
import { ReviewLinkPanel } from './review-link-panel';
import { NEW_REVIEW, originalOf, WordsStep, type ReviewDraft } from './words-step';

/** What still has to be done before a save, in words for next to the button. */
export function reviewBlocker(state: {
  wordsProblem: string | null;
  consent: boolean;
  drafts: number;
  hasCaption: boolean;
}): string | null {
  if (state.wordsProblem) return state.wordsProblem;
  if (!state.consent) return 'Tick in step 2 that the customer agreed.';
  if (!state.hasCaption) return 'Write a caption first.';
  if (state.drafts === 0) return 'Pick at least one channel.';
  return null;
}

/** A customer's review as a picture and draft posts, and the client's Google review link. */
export function ReviewsTab({ startWith }: { startWith?: Partial<ReviewDraft> }) {
  const rights = usePostRights();
  const clientId = useClientScopeKey();
  const { data, error: loadError, mutate } = useGrowth<ReviewCardsResponse>(REVIEW_CARD_PATH);
  const { data: channelData, error: channelError } = useChannels();

  const [draft, setDraft] = useState<ReviewDraft>({ ...NEW_REVIEW, ...startWith });
  const [consent, setConsent] = useState(false);
  const [consentNote, setConsentNote] = useState('');
  const [wanted, setWanted] = useState<Partial<ReviewDesign>>({});
  const [ownCaption, setOwnCaption] = useState<string | null>(null);
  const [ownChannels, setOwnChannels] = useState<PickedChannels | null>(null);
  const [date, setDate] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SaveReviewCardResult | null>(null);
  const lastRequest = useRef({ body: '', id: '' });

  const design: ReviewDesign = {
    layout: wanted.layout ?? 'quote',
    look: wanted.look ?? 'brand',
    language: wanted.language ?? data?.language ?? 'english',
    photo: wanted.photo ?? null,
  };
  const words = reviewWords(originalOf(draft), draft);
  const wordsProblem = reviewWordsProblem(words);
  const firstName = firstNameOf(draft.name);
  const caption = ownCaption ?? reviewCaption({ firstName, language: design.language });
  const channels = channelData?.channels ?? [];
  const chosen = ownChannels ?? defaultChannels(channels);
  const count = reviewDraftCount(chosen);
  const blocker = reviewBlocker({
    wordsProblem,
    consent,
    drafts: count,
    hasCaption: Boolean(caption.trim()),
  });
  const isInbox = draft.way === 'inbox';
  /** What the server draws from. The words of a message are read there again. */
  const picture = {
    text: isInbox ? null : draft.pasted,
    inboxMessageId: isInbox ? (draft.picked?.id ?? null) : null,
    hidePersonal: draft.hidePersonal,
    shortenTo: draft.shortenTo,
    firstName,
    source: draft.source,
    rating: draft.rating,
    layout: design.layout,
    look: design.look,
    language: design.language,
    photoId: design.layout === 'photo' ? (design.photo?.id ?? null) : null,
  };

  async function save() {
    const body = {
      ...picture,
      consent,
      consentNote,
      caption,
      channels: chosen,
      date: date ? new Date(date).toISOString() : null,
    };
    // The same save gets the same id, so pressing again after a lost answer makes nothing twice.
    const text = JSON.stringify(body);
    if (lastRequest.current.body !== text) {
      lastRequest.current = { body: text, id: crypto.randomUUID() };
    }
    setIsSaving(true);
    setError(null);
    try {
      setResult(
        await growthCall<SaveReviewCardResult>(REVIEW_CARD_PATH, 'POST', {
          requestId: lastRequest.current.id,
          ...body,
        })
      );
      void mutate();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setIsSaving(false);
    }
  }

  function again() {
    lastRequest.current = { body: '', id: '' };
    setResult(null);
    setDraft(NEW_REVIEW);
    setConsent(false);
    setConsentNote('');
    setWanted({ ...wanted, photo: null });
    setOwnCaption(null);
    setDate('');
  }

  return (
    <div className="flex flex-col gap-4">
      {result && (
        <SavedDrafts
          result={result}
          onAgain={again}
          check="The proof of consent is kept in the list below."
        />
      )}
      {!result && !rights.canDraft && <Empty>{postRightsHint(rights)}</Empty>}
      {!result && rights.canDraft && (
        <>
          <Step number={1} title="The review">
            <WordsStep
              draft={draft}
              words={words}
              onChange={(change, isNewText) => {
                setDraft({ ...draft, ...change });
                if (isNewText) setConsent(false);
                setError(null);
              }}
            />
          </Step>
          {!wordsProblem && (
            <>
              <Step number={2} title="The customer agreed">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5 size-5 shrink-0"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  <span>
                    The customer said yes to showing these words and their first name in posts of
                    this brand, and their photo if I add one.
                  </span>
                </label>
                <Field label="How and when they agreed (optional, but good to have)">
                  <Input
                    value={consentNote}
                    maxLength={REVIEW_LIMITS.consentNote}
                    placeholder="WhatsApp message on 12 December"
                    onChange={(event) => setConsentNote(event.target.value)}
                  />
                </Field>
                <p className="text-muted-foreground text-xs">
                  Your name and today’s date are kept with it as proof.
                </p>
              </Step>
              <Step number={3} title="Choose the look">
                <LookStep
                  design={design}
                  onDesign={(change) => setWanted({ ...wanted, ...change })}
                  request={picture}
                  brandReady={data?.brandReady ?? true}
                  clientId={clientId}
                />
              </Step>
              <Step number={4} title="Caption and channels">
                {channelError && <ErrorLine error={errorText(channelError)} />}
                {!channelData && !channelError && <Empty>Loading the channels…</Empty>}
                {channelData && (
                  <PostStep
                    caption={caption}
                    isOwnCaption={ownCaption !== null}
                    onCaption={setOwnCaption}
                    channels={channels}
                    providers={channelData.providers}
                    picked={chosen}
                    onPicked={setOwnChannels}
                    date={date}
                    onDate={setDate}
                  />
                )}
                <div className="border-border flex flex-wrap items-center gap-3 border-t pt-3">
                  <Button disabled={isSaving || blocker !== null} onClick={() => void save()}>
                    {isSaving ? 'Making the pictures…' : 'Save drafts'}
                  </Button>
                  <span className="text-muted-foreground text-sm">
                    {blocker ??
                      `Makes ${count} ${count === 1 ? 'draft' : 'drafts'}. Nothing is published.`}
                  </span>
                  <ErrorLine error={error} />
                </div>
              </Step>
            </>
          )}
        </>
      )}
      {loadError && (
        <Panel title="Review link and earlier cards">
          <p role="alert" className="text-danger text-sm">
            {errorText(loadError)}{' '}
            <button type="button" className="underline" onClick={() => void mutate()}>
              Try again
            </button>
          </p>
        </Panel>
      )}
      {!data && !loadError && <Empty>Loading the review link and earlier cards…</Empty>}
      {data && (
        <>
          <ReviewLinkPanel
            reviewUrl={data.reviewUrl}
            language={data.language}
            canChange={rights.canApprove}
            onSaved={() => void mutate()}
          />
          <CardList
            cards={data.cards}
            canDelete={rights.canDraft}
            onDeleted={() => void mutate()}
          />
        </>
      )}
    </div>
  );
}
