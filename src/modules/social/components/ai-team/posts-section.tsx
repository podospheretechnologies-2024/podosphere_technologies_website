'use client';

import { SearchCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { AI_TEAM_MAX_POSTS, AI_TEAM_ROLE_INFO, MADE_FORMAT_LABELS } from '../../config/ai-team';
import { useAction } from '../../hooks/use-ai-team';
import {
  canMake,
  canReview,
  costLine,
  isMissing,
  makePosts,
  matchesFilter,
  plural,
  POST_FILTER_LABELS,
  POST_FILTERS,
  postDateLabel,
  reviewLabel,
  reviewPosts,
  stepOf,
  type PostFilter,
  type QueueAnswer,
} from '../../lib/ai-team.client';
import { campaignMonthLabel } from '../../lib/campaign-themes.client';
import type { AiTeamOverview, TeamPostItem } from '../../types/ai-team';
import { Empty, Panel, Pill } from '../growth/growth-ui';
import { Problem, SkippedList } from './team-ui';

interface PostsSectionProps {
  clientId: string;
  overview: AiTeamOverview;
  canDraft: boolean;
  filter: PostFilter;
  onFilter: (filter: PostFilter) => void;
  onOpen: (group: string) => void;
  onChanged: () => Promise<unknown>;
}

const groupsOf = (posts: readonly TeamPostItem[]) =>
  posts.slice(0, AI_TEAM_MAX_POSTS).map((post) => post.group);

/** The posts of the month: the maker fills them, the reviewer looks at them, a person decides. */
export function PostsSection({
  clientId,
  overview,
  canDraft,
  filter,
  onFilter,
  onOpen,
  onChanged,
}: PostsSectionProps) {
  const { posts, aiReady, cost, timeZone, month } = overview;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState<(QueueAnswer & { did: 'make' | 'review' }) | null>(null);
  const { busy, error, run } = useAction<'make' | 'review'>();

  const shown = posts.filter((post) => matchesFilter(post, filter));
  // A post that was deleted, or that is being made now, does not count any more.
  const picked = posts.filter((post) => ticked.has(post.group) && isPickable(post));
  const pickable = shown.filter(isPickable);
  const toMake = picked.length > 0 ? picked.filter(canMake) : posts.filter(isMissing);
  const toReview = picked.filter(canReview);
  const makeCount = Math.min(toMake.length, AI_TEAM_MAX_POSTS);
  const madeBefore = picked.filter((post) => canMake(post) && post.made !== null).length;
  const allTicked = pickable.length > 0 && pickable.every((post) => ticked.has(post.group));

  function tick(groups: string[], on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      for (const group of groups) {
        if (on) next.add(group);
        else next.delete(group);
      }
      return next;
    });
  }

  function start(did: 'make' | 'review', groups: string[]) {
    setAnswer(null);
    void run(did, async () => {
      const queued =
        did === 'make' ? await makePosts(clientId, groups) : await reviewPosts(clientId, groups);
      setAnswer({ ...queued, did });
      setTicked(new Set());
      await onChanged();
    });
  }

  return (
    <Panel title={`3. Maker and 4. Reviewer: posts of ${campaignMonthLabel(month)}`}>
      <p className="text-muted-foreground text-sm">
        {AI_TEAM_ROLE_INFO.MAKER.does} The reviewer then looks at each one. Open a post to see it,
        change it and use it.
      </p>
      {posts.length === 0 ? (
        <Empty>
          No posts in this month yet. Plan the month first, or add a post in the calendar.
        </Empty>
      ) : (
        <>
          <SegmentedControl
            label="Posts to show"
            options={POST_FILTERS.map((value) => ({
              value,
              label: `${POST_FILTER_LABELS[value]} (${posts.filter((post) => matchesFilter(post, value)).length})`,
            }))}
            value={filter}
            onChange={onFilter}
          />

          {canDraft && (
            <div className="border-border bg-surface sticky top-0 z-10 space-y-1.5 border-y py-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="mr-2 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={allTicked}
                    disabled={pickable.length === 0}
                    onChange={(event) =>
                      tick(
                        pickable.map((post) => post.group),
                        event.target.checked
                      )
                    }
                    className="accent-primary size-4"
                  />
                  Tick all shown
                </label>
                <Button
                  size="sm"
                  variant="ai"
                  disabled={busy !== null || makeCount === 0}
                  onClick={() => start('make', groupsOf(toMake))}
                >
                  <Sparkles aria-hidden className="size-4" />
                  {busy === 'make'
                    ? 'Starting…'
                    : picked.length > 0
                      ? `Make ${plural(makeCount, 'post')}`
                      : `Make all that are missing (${makeCount})`}
                </Button>
                {picked.length > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy !== null || toReview.length === 0}
                      onClick={() => start('review', groupsOf(toReview))}
                    >
                      <SearchCheck aria-hidden className="size-4" />
                      {busy === 'review'
                        ? 'Starting…'
                        : `Review ${plural(Math.min(toReview.length, AI_TEAM_MAX_POSTS), 'post')}`}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => setTicked(new Set())}
                    >
                      Clear
                    </Button>
                  </>
                )}
              </div>
              <p className="text-muted-foreground text-xs">
                {makeCount > 0
                  ? costLine(makeCount, cost.postUsd, overview)
                  : picked.length > 0
                    ? 'None of the ticked posts can be made now.'
                    : 'No post is missing. Tick posts to make them again or to review them.'}
                {toMake.length > AI_TEAM_MAX_POSTS &&
                  ` ${toMake.length - AI_TEAM_MAX_POSTS} more can go in the next round.`}
                {madeBefore > 0 && (
                  <span className="text-warning">
                    {' '}
                    {plural(madeBefore, 'post')} already made: a new version takes the place of the
                    old one, with your changes to it.
                  </span>
                )}
              </p>
            </div>
          )}
          <Problem>{error}</Problem>
          {answer && (
            <div role="status" className="space-y-1 text-sm">
              <p>{queuedLine(answer, aiReady)}</p>
              <SkippedList skipped={answer.skipped} />
            </div>
          )}

          {shown.length === 0 ? (
            <Empty>No post of this kind. Choose “All” to see the rest.</Empty>
          ) : (
            <ul className="divide-border divide-y">
              {shown.map((post) => (
                <PostRow
                  key={post.group}
                  post={post}
                  timeZone={timeZone}
                  canDraft={canDraft}
                  ticked={ticked.has(post.group) && isPickable(post)}
                  onTick={(on) => tick([post.group], on)}
                  onOpen={() => onOpen(post.group)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}

function isPickable(post: TeamPostItem): boolean {
  return canMake(post) || canReview(post);
}

function queuedLine(
  { queued, did }: QueueAnswer & { did: 'make' | 'review' },
  aiReady: boolean
): string {
  if (queued === 0) return 'Nothing was started.';
  if (!aiReady && did === 'make') return `${plural(queued, 'post')} went into the work file.`;
  return did === 'make'
    ? `The maker works on ${plural(queued, 'post')}. You can leave this page.`
    : `The reviewer looks at ${plural(queued, 'post')}${aiReady ? '' : ', with the fixed rules only'}.`;
}

function PostRow({
  post,
  timeZone,
  canDraft,
  ticked,
  onTick,
  onOpen,
}: {
  post: TeamPostItem;
  timeZone: string;
  canDraft: boolean;
  ticked: boolean;
  onTick: (on: boolean) => void;
  onOpen: () => void;
}) {
  const step = stepOf(post);
  const review = reviewLabel(post.review);
  const title = post.title.trim() || 'Post without text';
  const failed = [post.made, post.review].find((job) => job?.state === 'FAILED');
  return (
    <li className="flex items-start gap-3 py-3">
      {canDraft && (
        <input
          type="checkbox"
          aria-label={`Tick ${title}`}
          checked={ticked}
          disabled={!isPickable(post)}
          title={post.locked ?? undefined}
          onChange={(event) => onTick(event.target.checked)}
          className="accent-primary mt-1 size-4 shrink-0"
        />
      )}
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-1.5 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="min-w-0 space-y-0.5">
          <button
            type="button"
            onClick={onOpen}
            className="line-clamp-2 text-left text-sm font-medium break-words hover:underline"
          >
            {title}
          </button>
          <p className="text-muted-foreground text-xs break-words">
            {postDateLabel(post.publishDate, timeZone)} · {MADE_FORMAT_LABELS[post.format]}
            {post.channels.length > 0 && ` · ${post.channels.join(', ')}`}
          </p>
          {post.locked && (
            <p className="text-muted-foreground text-xs break-words">
              Not for the maker: {post.locked}
            </p>
          )}
          {failed?.note && <p className="text-danger text-xs break-words">{failed.note}</p>}
        </div>
        <div className="flex flex-wrap items-start gap-1.5 md:flex-col md:items-end">
          <Pill tone={step.tone}>{step.label}</Pill>
          {review && <Pill tone={review.tone}>{review.label}</Pill>}
        </div>
      </div>
    </li>
  );
}
