'use client';

import { SearchCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { MADE_LIMITS, SLIDE_LOOK_LABELS, SLIDE_LOOKS, type SlideLook } from '../../config/ai-team';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useAction, useTeamPost } from '../../hooks/use-ai-team';
import {
  addSlide,
  canMake,
  canReview,
  changesOf,
  costLine,
  draftOf,
  draftProblem,
  errorText,
  findingCounts,
  findingsFor,
  isBusy,
  makePosts,
  moveSlide,
  parseHashtags,
  postDateLabel,
  putInPost,
  removeSlide,
  reviewLabel,
  reviewPosts,
  saveMadePost,
  slideImageUrl,
  stopMaking,
  stepOf,
  wishFromFindings,
  type MadeChanges,
  type MadeDraft,
  type QueueAnswer,
  type SlideDraft,
} from '../../lib/ai-team.client';
import { revalidatePosts } from '../../lib/posts.client';
import type { MadePost, PostReview, TeamPostDetail, TeamSlide } from '../../types/ai-team';
import { CopyButton, Empty, Pill } from '../growth/growth-ui';
import { MediaThumb } from '../posts/composer/media-thumb';
import { FindingsList } from './findings-list';
import { MakerRequest } from './maker-request';
import { ReelForm } from './reel-form';
import { SlideForm } from './slide-form';
import { SlideStrip } from './slide-strip';
import { ConfirmDialog, Problem, SkippedList, TextField } from './team-ui';

interface PostPanelProps {
  clientId: string;
  group: string;
  timeZone: string;
  aiKey: { aiReady: boolean; clientKey: boolean };
  postUsd: number;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
  onClose: () => void;
}

type PanelAction = 'stop' | 'make' | 'fix' | 'review' | 'save' | 'look' | 'use';

/** One post: what was made, what the reviewer says, and every way to change it. */
export function PostPanel({
  clientId,
  group,
  timeZone,
  aiKey,
  postUsd,
  canDraft,
  onChanged,
  onClose,
}: PostPanelProps) {
  const { data, error: loadError, mutate } = useTeamPost(clientId, group);
  /** Own changes that are not saved. New answers from the server never touch them. */
  const [edits, setEdits] = useState<MadeDraft | null>(null);
  /** The version that was on screen when the question came up. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, run } = useAction<PanelAction>();

  const made = data?.madePost ?? null;
  const version = data?.made?.updatedAt ?? '';
  const draft = edits ?? (made ? draftOf(made, version) : null);
  const changes = edits && made ? changesOf(edits, made) : null;

  async function refresh() {
    await Promise.all([mutate(), onChanged()]);
  }

  /** The maker and the reviewer start in the background; the panel then looks by itself. */
  function start(action: 'make' | 'fix' | 'review', ask: () => Promise<QueueAnswer>) {
    setNotice(null);
    setSkipped([]);
    return run(action, async () => {
      const answer = await ask();
      setSkipped(answer.skipped);
      await refresh();
    });
  }

  function save(action: 'save' | 'look', extra: MadeChanges = {}) {
    setNotice(null);
    return run(action, async () => {
      const saved = await saveMadePost(clientId, group, edits?.version ?? version, {
        ...changes,
        ...extra,
      }).catch((saveError) => {
        void refresh(); // Shows the newer version beside the changes that are not saved.
        throw saveError;
      });
      setEdits(null);
      await mutate(saved, { revalidate: false });
      void onChanged();
    });
  }

  async function putIn(seen: string) {
    const replaceMedia = Boolean(data?.hasMedia && made?.format !== 'reel');
    const saved = await putInPost(clientId, group, seen, replaceMedia).catch((putError) => {
      void refresh(); // Most often somebody changed the post, and this shows what it is now.
      throw putError;
    });
    await mutate(saved, { revalidate: false });
    setNotice('It is in the draft post now. Nothing was sent to the client.');
    void onChanged();
    void revalidatePosts();
  }

  return (
    <Modal
      open
      size="xl"
      title={data ? data.title.trim().slice(0, 120) || 'Post without text' : 'Post'}
      description={
        data ? [postDateLabel(data.publishDate, timeZone), ...data.channels].join(' · ') : undefined
      }
      onClose={onClose}
      mayClose={() => !changes || window.confirm('Close without saving your changes?')}
    >
      {!data ? (
        loadError ? (
          <div className="flex flex-wrap items-center gap-3">
            <Problem>{errorText(loadError)}</Problem>
            <Button size="sm" variant="secondary" onClick={() => void mutate()}>
              Try again
            </Button>
          </div>
        ) : (
          <Empty>Loading the post…</Empty>
        )
      ) : (
        <PanelBody
          data={data}
          draft={draft}
          changes={changes}
          isOldDraft={changes !== null && edits !== null && edits.version !== version}
          clientId={clientId}
          canDraft={canDraft}
          busy={busy}
          cost={costLine(1, postUsd, aiKey)}
          onEdit={setEdits}
          onSave={() => void save('save')}
          onLook={(look) => void save('look', { look })}
          onStop={() =>
            void run('stop', async () => {
              await mutate(await stopMaking(clientId, group), { revalidate: false });
              void onChanged();
            })
          }
          onMake={(input) => start('make', () => makePosts(clientId, [group], input))}
          onFix={(wish) => void start('fix', () => makePosts(clientId, [group], { wish }))}
          onReview={() => void start('review', () => reviewPosts(clientId, [group]))}
          onUse={() => {
            setNotice(null);
            if (
              data.review?.must ||
              data.made?.outdated ||
              (data.hasMedia && made?.format !== 'reel')
            ) {
              setConfirming(version);
            } else {
              void run('use', () => putIn(version));
            }
          }}
          messages={
            <>
              <Problem>{error}</Problem>
              {loadError && (
                <Problem>Could not load the newest state. {errorText(loadError)}</Problem>
              )}
              <div role="status" className="space-y-1 text-sm empty:hidden">
                {notice && <p className="text-success">{notice}</p>}
                <SkippedList skipped={skipped} />
              </div>
            </>
          }
        />
      )}
      {confirming && data && (
        <ConfirmDialog
          title="Use it in the post?"
          confirmLabel={data.review?.must ? 'Use it anyway' : 'Use in the post'}
          busyLabel="Putting it in…"
          onConfirm={() => putIn(confirming)}
          onClose={() => setConfirming(null)}
        >
          {data.review?.must ? (
            <p>
              The reviewer found {data.review.must} {data.review.must === 1 ? 'thing' : 'things'} to
              fix{data.review.outdated ? ' before your last change' : ''}. Please look at{' '}
              {data.review.must === 1 ? 'it' : 'them'} first.
            </p>
          ) : null}
          {data.hasMedia && made?.format !== 'reel' && (
            <p>The pictures or video that are in the post now are replaced by the new ones.</p>
          )}
          {data.made?.outdated && (
            <p>
              The text on the calendar was changed after this was made. It is replaced by the text
              here.
            </p>
          )}
          <p className="text-muted-foreground">
            The post stays a draft. Nothing goes to the client from here.
          </p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

interface PanelBodyProps {
  data: TeamPostDetail;
  draft: MadeDraft | null;
  changes: MadeChanges | null;
  /** The maker made a new version while somebody was typing. */
  isOldDraft: boolean;
  clientId: string;
  canDraft: boolean;
  busy: PanelAction | null;
  cost: string;
  messages: ReactNode;
  onEdit: (draft: MadeDraft | null) => void;
  onSave: () => void;
  onLook: (look: SlideLook) => void;
  onStop: () => void;
  onMake: (input: { format: MadePost['format']; wish: string }) => Promise<boolean>;
  onFix: (wish: string) => void;
  onReview: () => void;
  onUse: () => void;
}

function PanelBody({
  data,
  draft,
  changes,
  isOldDraft,
  clientId,
  canDraft,
  busy,
  cost,
  messages,
  onEdit,
  onSave,
  onLook,
  onStop,
  onMake,
  onFix,
  onReview,
  onUse,
}: PanelBodyProps) {
  const [selected, setSelected] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const stripRef = useRef<HTMLUListElement>(null);

  const { group, madePost: made, reviewResult } = data;
  const version = data.made?.updatedAt ?? '';
  const makerBusy = isBusy(data.made);
  const step = stepOf(data);
  const review = reviewLabel(data.review);
  const findings = reviewResult?.findings ?? [];
  /** What was made can be changed by hand. */
  const canEdit = canDraft && canMake(data) && busy === null;
  /** The maker would write over changes that are not saved. */
  const canAsk = canEdit && changes === null;

  const slides = draft?.slides ?? [];
  const current = Math.min(selected, Math.max(slides.length - 1, 0));
  const entry: SlideDraft | undefined = slides[current];
  const problem = draft && changes ? draftProblem(draft) : null;

  function select(index: number) {
    setSelected(index);
    // After the new slide is on the page.
    requestAnimationFrame(() =>
      stripRef.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'center' })
    );
  }

  function editSlides(next: SlideDraft[], show: number) {
    if (!draft) return;
    onEdit({ ...draft, slides: next });
    select(show);
  }

  function editSlide(change: Partial<TeamSlide>) {
    if (!draft) return;
    onEdit({
      ...draft,
      slides: slides.map((item, index) =>
        index === current ? { ...item, slide: { ...item.slide, ...change } } : item
      ),
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={step.tone}>{step.label}</Pill>
        {review && <Pill tone={review.tone}>{review.label}</Pill>}
        <Link
          href={`${SOCIAL_BASE_PATH}/calendar?${new URLSearchParams({ post: group, client: clientId })}`}
          className="text-primary ml-auto text-sm hover:underline"
        >
          Open in the calendar
        </Link>
      </div>
      {data.locked && (
        <p className="text-muted-foreground text-sm">Not for the maker: {data.locked}</p>
      )}
      <div role="status" className="text-sm empty:hidden">
        {data.made?.state === 'QUEUED' && 'The maker starts soon. You can close this window.'}
        {data.made?.state === 'RUNNING' &&
          'The maker works on this post. You can close this window.'}
        {data.made?.state === 'NEEDS_ANSWER' &&
          'This post is in the work file. Download the file on the page and put the answers back.'}
      </div>
      {data.made?.canStop && canDraft && !data.locked && (
        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={onStop}>
          {data.made.state === 'NEEDS_ANSWER'
            ? 'Take it out of the work file'
            : 'Go back to the version from before'}
        </Button>
      )}
      {(data.made?.state === 'READY' || data.made?.state === 'ACCEPTED') && data.made.note && (
        <p className="text-warning text-sm">{data.made.note}</p>
      )}
      {data.made?.state === 'FAILED' && (
        <Problem>The maker could not make it. {data.made.note ?? 'Try again.'}</Problem>
      )}
      {data.made?.outdated && !makerBusy && (
        <p className="text-warning text-sm">
          The post in the calendar changed after this was made. Check that it still fits.
        </p>
      )}
      {messages}
      {isOldDraft && draft && (
        <div role="alert" className="border-warning space-y-2 rounded-lg border p-3 text-sm">
          <p>There is a new version of this post, and you have changes that are not saved.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => onEdit(null)}>
              Show the new version
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                onEdit({
                  ...draft,
                  version,
                  // The pictures of the new version do not belong to these words.
                  slides: slides.map((item) => ({ ...item, saved: null })),
                })
              }
            >
              Keep mine
            </Button>
          </div>
        </div>
      )}

      {made && draft ? (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            {made.format === 'reel' && draft.reel ? (
              <ReelForm
                reel={draft.reel}
                disabled={!canEdit}
                onChange={(reel) => onEdit({ ...draft, reel })}
              />
            ) : (
              <>
                <SlideStrip
                  slides={slides}
                  made={made}
                  selected={current}
                  findings={findings}
                  imageUrl={(slide) => slideImageUrl(clientId, group, slide, version)}
                  listRef={stripRef}
                  onSelect={select}
                />
                <p role="status" className="sr-only">
                  {announcement}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">Background</span>
                  <SegmentedControl
                    label="Background of the slides"
                    options={SLIDE_LOOKS.map((look) => ({
                      value: look,
                      label: SLIDE_LOOK_LABELS[look],
                    }))}
                    value={made.look}
                    onChange={onLook}
                    disabled={!canEdit || problem !== null || isOldDraft}
                  />
                  <span className="text-muted-foreground text-xs">
                    {busy === 'look' ? 'Saving…' : 'Saved at once, with your other changes'}
                  </span>
                </div>
                {entry && (
                  <div className="border-border space-y-4 border-t pt-4">
                    <FindingsList findings={findingsFor(findings, entry.saved)} />
                    <fieldset disabled={!canEdit} className="min-w-0">
                      <SlideForm
                        slide={entry.slide}
                        index={current}
                        total={slides.length}
                        isCarousel={made.format === 'carousel'}
                        onChange={editSlide}
                        onMove={(to) => {
                          editSlides(moveSlide(slides, current, to), to);
                          setAnnouncement(`Slide ${current + 1} is now slide ${to + 1}.`);
                        }}
                        onAdd={() => {
                          editSlides(addSlide(slides, current), current + 1);
                          setAnnouncement(`New slide ${current + 2} added.`);
                        }}
                        onRemove={() => {
                          editSlides(removeSlide(slides, current), Math.max(current - 1, 0));
                          setAnnouncement(`Slide ${current + 1} removed.`);
                        }}
                      />
                    </fieldset>
                  </div>
                )}
              </>
            )}
            {made.leftOut.length > 0 && (
              <details className="border-border rounded-lg border">
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                  Taken out by the checks ({made.leftOut.length})
                </summary>
                <ul className="border-border list-disc space-y-1 border-t py-2 pr-3 pl-7 text-sm">
                  {made.leftOut.map((note, index) => (
                    <li key={index} className="break-words">
                      {note}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <div className="min-w-0 space-y-5">
            <section className="space-y-3">
              <FindingsList findings={findingsFor(findings, 0)} />
              <fieldset disabled={!canEdit} className="min-w-0 space-y-3">
                <TextField
                  label="Caption"
                  value={draft.caption}
                  rows={10}
                  maxLength={MADE_LIMITS.caption}
                  showCount
                  onChange={(caption) => onEdit({ ...draft, caption })}
                />
                <TextField
                  label="Hashtags"
                  value={draft.hashtags}
                  hint={`At most ${MADE_LIMITS.hashtags}, with a space between them.`}
                  onChange={(hashtags) => onEdit({ ...draft, hashtags })}
                />
              </fieldset>
              <CopyButton
                label="Copy caption and hashtags"
                text={[draft.caption, parseHashtags(draft.hashtags).join(' ')]
                  .filter(Boolean)
                  .join('\n\n')}
              />
            </section>
            <ReviewBox
              data={data}
              result={reviewResult}
              slides={slides}
              canAsk={canAsk}
              canDraft={canDraft}
              busy={busy}
              onSelect={select}
              onFix={onFix}
              onReview={onReview}
            />
            {canDraft && !data.locked && (
              <section className="border-border space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Change something</h3>
                <MakerRequest
                  format={made.format}
                  isMade
                  disabled={!canAsk}
                  busy={busy === 'make'}
                  cost={cost}
                  onMake={onMake}
                />
              </section>
            )}
          </div>
        </div>
      ) : (
        canDraft &&
        !data.locked &&
        !makerBusy &&
        data.made?.state !== 'NEEDS_ANSWER' && (
          <MakerRequest
            format={data.format}
            isMade={false}
            disabled={!canAsk}
            busy={busy === 'make'}
            cost={cost}
            onMake={onMake}
          />
        )
      )}

      <OnTheCalendar data={data} open={!made} />

      {made && canDraft && (
        <div className="border-border bg-surface sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-wrap items-center justify-end gap-3 border-t px-6 py-3">
          <p role="status" className="text-muted-foreground mr-auto text-sm">
            {problem ??
              (changes
                ? 'Your changes are not saved yet.'
                : data.made?.state === 'ACCEPTED'
                  ? 'This version is in the post.'
                  : 'Nothing goes to the client from here.')}
          </p>
          {changes ? (
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => onEdit(null)}>
                Undo my changes
              </Button>
              <Button disabled={!canEdit || problem !== null || isOldDraft} onClick={onSave}>
                {busy === 'save' ? 'Saving…' : 'Save changes'}
              </Button>
            </>
          ) : (
            <Button
              variant={data.made?.state === 'ACCEPTED' ? 'secondary' : 'primary'}
              disabled={!canEdit}
              onClick={onUse}
            >
              {busy === 'use'
                ? 'Putting it in…'
                : data.made?.state === 'ACCEPTED'
                  ? 'Use in the post again'
                  : 'Use in the post'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ReviewBox({
  data,
  result,
  slides,
  canAsk,
  canDraft,
  busy,
  onSelect,
  onFix,
  onReview,
}: {
  data: TeamPostDetail;
  result: PostReview | null;
  slides: readonly SlideDraft[];
  canAsk: boolean;
  canDraft: boolean;
  busy: PanelAction | null;
  onSelect: (index: number) => void;
  onFix: (wish: string) => void;
  onReview: () => void;
}) {
  const review = reviewLabel(data.review);
  const findings = result?.findings ?? [];
  const { wish, leftOut } = wishFromFindings(findings);
  const reviewing = isBusy(data.review);
  const withFindings = slides
    .map((entry, index) => ({ index, ...findingCounts(findingsFor(findings, entry.saved)) }))
    .filter(({ must, look }) => must + look > 0);

  return (
    <section className="border-border space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Reviewer</h3>
      <p role="status" className="text-sm">
        {review ? review.label : 'Not reviewed yet.'}
      </p>
      {data.review?.state === 'FAILED' && <Problem>{data.review.note ?? 'Try again.'}</Problem>}
      {data.review?.outdated && findings.length > 0 && (
        <p className="text-muted-foreground text-xs">
          The post changed after this review, so some of it may be fixed already.
        </p>
      )}
      {result && !result.aiLooked && (
        <p className="text-muted-foreground text-xs">
          Only the fixed rules of the app looked at it, not the AI. Read it yourself too.
        </p>
      )}
      {withFindings.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {withFindings.map(({ index, must, look }) => (
            <li key={index}>
              <Button size="sm" variant="secondary" onClick={() => onSelect(index)}>
                Slide {index + 1} ({must + look})
              </Button>
            </li>
          ))}
        </ul>
      )}
      {canDraft && (
        <div className="flex flex-wrap gap-2">
          {findings.length > 0 && !data.locked && (
            <Button
              size="sm"
              variant="ai"
              disabled={!canAsk || reviewing}
              onClick={() => onFix(wish)}
            >
              <Sparkles aria-hidden className="size-4" />
              {busy === 'fix' ? 'Starting…' : 'Ask the maker to fix these'}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={!canReview(data) || busy !== null}
            onClick={onReview}
          >
            <SearchCheck aria-hidden className="size-4" />
            {busy === 'review' ? 'Starting…' : data.review ? 'Review again' : 'Ask the reviewer'}
          </Button>
        </div>
      )}
      {leftOut > 0 && (
        <p className="text-muted-foreground text-xs">
          The maker gets the most important ones first. {leftOut} did not fit; ask again after that.
        </p>
      )}
    </section>
  );
}

/** What the client would see today, to compare. */
function OnTheCalendar({ data, open }: { data: TeamPostDetail; open: boolean }) {
  return (
    <details open={open} className="border-border rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
        On the calendar now
      </summary>
      <div className="border-border space-y-3 border-t p-3 text-sm">
        {data.content.trim() ? (
          <p className="break-words whitespace-pre-wrap">{data.content}</p>
        ) : (
          <Empty>No text yet.</Empty>
        )}
        {data.brief && (
          <p className="break-words whitespace-pre-wrap">
            <span className="text-muted-foreground">Notes for the picture or video: </span>
            {data.brief}
          </p>
        )}
        {data.media.length > 0 ? (
          <ul aria-label="Pictures and videos in the post" className="flex flex-wrap gap-2">
            {data.media.map((media, index) => (
              <li
                key={`${media.url}:${index}`}
                className="bg-surface-muted relative size-24 overflow-hidden rounded-md"
              >
                <MediaThumb media={media} sizes="96px" />
                <span className="sr-only">
                  {media.alt || `${media.type === 'video' ? 'Video' : 'Picture'} ${index + 1}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No picture or video yet.</Empty>
        )}
      </div>
    </details>
  );
}
