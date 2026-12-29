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
import { editPlanPost, planDayLabel } from '../../../lib/research-report';
import type { PlanPost } from '../../../types/research';
import { Pill } from '../../growth/growth-ui';
import { Problem, TextField } from '../../ai-team/team-ui';
import { SourceList } from '../report/source-list';

interface PlanPostCardProps {
  clientId: string;
  post: PlanPost;
  /** First day that can be picked. */
  startDay: string;
  /** Another post of this client is on that day. */
  isDayBusy: boolean;
  isTicked: boolean;
  canDraft: boolean;
  onTick: () => void;
  onChanged: () => Promise<unknown>;
}

export function PlanPostCard({
  clientId,
  post,
  startDay,
  isDayBusy,
  isTicked,
  canDraft,
  onTick,
  onChanged,
}: PlanPostCardProps) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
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
              disabled={isOver || editing}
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
        {editing ? (
          <EditForm
            clientId={clientId}
            post={post}
            startDay={startDay}
            onChanged={onChanged}
            onClose={() => setEditing(false)}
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
                <Button variant="secondary" onClick={() => setEditing(true)}>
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
  onChanged,
  onClose,
}: Pick<PlanPostCardProps, 'clientId' | 'post' | 'startDay' | 'onChanged'> & {
  onClose: () => void;
}) {
  const [day, setDay] = useState(post.day);
  const [caption, setCaption] = useState(post.caption);
  const [brief, setBrief] = useState(post.brief);
  const { busy, error, run } = useAction<'save'>();
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const saved = await run('save', async () => {
          await editPlanPost(clientId, { id: post.id, day, caption, brief });
          await onChanged();
        });
        if (saved) onClose();
      }}
    >
      <label className="block space-y-1 font-medium">
        <span className="block">Day</span>
        <Input
          type="date"
          value={day}
          min={startDay}
          required
          onChange={(event) => setDay(event.target.value)}
          className="font-normal sm:w-56"
        />
      </label>
      <TextField
        label="Caption"
        value={caption}
        onChange={setCaption}
        rows={8}
        maxLength={POST_CONTENT_MAX_LENGTH}
        hint={
          isOnHold(caption)
            ? 'Fill in the part in [brackets], then delete the [HOLD] note at the start.'
            : undefined
        }
      />
      <TextField label="What to make" value={brief} onChange={setBrief} rows={4} maxLength={2000} />
      <Problem>{error}</Problem>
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
