'use client';

import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { isOnHold } from '../../../config/hold';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import { POST_CONTENT_MAX_LENGTH } from '../../../config/posts';
import { PLAN_FORMAT_LABELS } from '../../../config/research';
import { useAction } from '../../../hooks/use-ai-team';
import { useLeaveWarning } from '../../../hooks/use-leave-warning';
import { editBase, isClash } from '../../../lib/edit-clash';
import { editPlanPost, planDayLabel, type PlanPostWords } from '../../../lib/research-report';
import type { PlanPost } from '../../../types/research';
import { Pill } from '../../growth/growth-ui';
import { Problem, TextField } from '../../ai-team/team-ui';
import { PHONE_FIELD } from '../data/add-source';
import { SourceList } from '../report/source-list';
import { SavedNow } from '../saved-now';

interface PlanPostCardProps {
  clientId: string;
  post: PlanPost;
  /** First day that can be picked. */
  startDay: string;
  /** Another post of this client is on that day. */
  isDayBusy: boolean;
  isTicked: boolean;
  isEditing: boolean;
  canDraft: boolean;
  onTick: () => void;
  /** Starts or ends a change. A post that is being changed is not ticked. */
  onEdit: () => void;
  onChanged: () => Promise<unknown>;
}

export function PlanPostCard({
  clientId,
  post,
  startDay,
  isDayBusy,
  isTicked,
  isEditing,
  canDraft,
  onTick,
  onEdit,
  onChanged,
}: PlanPostCardProps) {
  const [open, setOpen] = useState(false);
  const [wasTicked, setWasTicked] = useState(false);
  const bodyId = useId();
  const isDraft = post.draftGroup !== null;
  const isOver = !isDraft && post.day < startDay;
  return (
    <li className="border-border bg-surface min-w-0 rounded-lg border">
      <div className="flex items-start gap-1 p-2">
        {canDraft && !isDraft && (
          <label className="flex size-10 shrink-0 cursor-pointer items-center justify-center">
            <span className="sr-only">Save &ldquo;{post.title}&rdquo; as a draft</span>
            <input
              type="checkbox"
              checked={isTicked}
              disabled={isOver || isEditing}
              onChange={onTick}
              className="accent-primary size-5"
            />
          </label>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
          className="hover:bg-surface-muted focus-visible:outline-primary flex min-h-10 min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-1.5 text-left focus-visible:outline-2"
        >
          <span className="min-w-0 flex-1 space-y-1">
            <span className="text-muted-foreground block text-sm">
              {planDayLabel(post.day)} · {PLAN_FORMAT_LABELS[post.format]}
            </span>
            <span className="block text-sm font-semibold break-words">{post.title}</span>
            <span className="flex flex-wrap gap-1 empty:hidden">
              {isDraft && <Pill tone="good">Draft in the calendar</Pill>}
              {!isDraft && isOnHold(post.caption) && <Pill tone="warn">A fact is missing</Pill>}
              {isOver && <Pill tone="bad">This day is over</Pill>}
              {!isDraft && isDayBusy && <Pill tone="warn">Day has a post already</Pill>}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn('mt-1 size-4 shrink-0 motion-safe:transition', open && 'rotate-180')}
          />
        </button>
      </div>
      <div
        id={bodyId}
        hidden={!open}
        className="border-border space-y-3 border-t p-3 text-sm sm:px-4"
      >
        {isEditing ? (
          <EditForm
            clientId={clientId}
            post={post}
            startDay={startDay}
            wasTicked={wasTicked}
            onChanged={onChanged}
            onClose={onEdit}
          />
        ) : (
          <>
            {post.hook && (
              <p className="break-words">
                <span className="text-muted-foreground">Opens with: </span>
                {post.hook}
              </p>
            )}
            <div>
              <p className="text-muted-foreground">Caption</p>
              <p className="break-words whitespace-pre-line">{post.caption}</p>
              {post.hashtags.length > 0 && (
                <p className="text-primary mt-1 break-words">{post.hashtags.join(' ')}</p>
              )}
            </div>
            {post.brief && (
              <div>
                <p className="text-muted-foreground">What to make</p>
                <p className="break-words whitespace-pre-line">{post.brief}</p>
              </div>
            )}
            {post.why && (
              <p className="break-words">
                <span className="text-muted-foreground">Why this post: </span>
                {post.why}
              </p>
            )}
            <SourceList sources={post.sources} />
            {isDraft ? (
              <Link
                href={`${SOCIAL_BASE_PATH}/calendar?day=${post.day}`}
                className="text-primary inline-flex min-h-10 items-center underline"
              >
                Open it in the calendar
              </Link>
            ) : (
              canDraft && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setWasTicked(isTicked);
                    onEdit();
                  }}
                >
                  Change
                </Button>
              )
            )}
          </>
        )}
      </div>
    </li>
  );
}

function EditForm({
  clientId,
  post,
  startDay,
  wasTicked,
  onChanged,
  onClose,
}: Pick<PlanPostCardProps, 'clientId' | 'post' | 'startDay' | 'onChanged'> & {
  /** Ticked until the change began. */
  wasTicked: boolean;
  onClose: () => void;
}) {
  const savedNow: PlanPostWords = { day: post.day, caption: post.caption, brief: post.brief };
  const [started, setStarted] = useState(savedNow);
  const [typed, setTyped] = useState(savedNow);
  const [isRefused, setIsRefused] = useState(false);
  const { busy, error, run } = useAction<'save'>();
  const { base, isNewer } = editBase(started, savedNow, isRefused);
  const { day, caption, brief } = typed;
  const set = (change: Partial<PlanPostWords>) => setTyped((now) => ({ ...now, ...change }));
  useLeaveWarning(day !== base.day || caption !== base.caption || brief !== base.brief);

  async function save() {
    try {
      await editPlanPost(clientId, { id: post.id, ...typed, was: base });
    } catch (saveError) {
      if (isClash(saveError)) {
        await onChanged().catch(() => undefined);
        setIsRefused(true);
      }
      throw saveError;
    }
    await onChanged();
  }

  return (
    <form
      className={cn('space-y-3', PHONE_FIELD)}
      onSubmit={async (event) => {
        event.preventDefault();
        if (await run('save', save)) onClose();
      }}
    >
      {wasTicked && (
        <p className="text-warning">
          This post is not ticked while you change it. Tick it again when you are done.
        </p>
      )}
      <label className="block space-y-1 font-medium">
        <span className="block">Day</span>
        <Input
          type="date"
          value={day}
          min={startDay}
          required
          onChange={(event) => set({ day: event.target.value })}
          className="font-normal sm:w-56"
        />
      </label>
      <TextField
        label="Caption"
        value={caption}
        onChange={(next) => set({ caption: next })}
        rows={8}
        maxLength={POST_CONTENT_MAX_LENGTH}
        hint={
          isOnHold(caption)
            ? 'Fill in the part in [brackets], then delete the [HOLD] note at the start.'
            : undefined
        }
      />
      <TextField
        label="What to make"
        value={brief}
        onChange={(next) => set({ brief: next })}
        rows={4}
        maxLength={2000}
      />
      <Problem>{error}</Problem>
      {isNewer && (
        <SavedNow
          parts={[
            ['Day', planDayLabel(base.day)],
            ['Caption', base.caption],
            ['What to make', base.brief],
          ]}
          onTake={() => {
            setStarted(base);
            setTyped(base);
          }}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy !== null || !caption.trim() || !day}>
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
