import { apiFetch } from '@/shared/lib/fetcher';
import {
  AI_TEAM_API_ROUTE,
  AI_TEAM_MAX_FILE_BYTES,
  AI_TEAM_MAX_POSTS,
  MADE_LIMITS,
  SLIDE_LIMITS,
  type ClientMessageLanguage,
  type MadeFormat,
  type SlideLook,
} from '../config/ai-team';
import type {
  AiTeamOverview,
  AiTeamRoleState,
  AiTeamSwitch,
  AiTeamWorkImport,
  MadePost,
  ReviewFinding,
  TeamJobInfo,
  TeamPostDetail,
  TeamPostItem,
  TeamPostStep,
  TeamReelScript,
  TeamSlide,
} from '../types/ai-team';

/* ---------- Requests ---------- */

/** The client is named in the address, so it is the one on screen in every open tab. */
export function aiTeamUrl(
  clientId: string,
  path = '',
  params: Record<string, string | null> = {}
): string {
  const query = new URLSearchParams({ client: clientId });
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  return `${AI_TEAM_API_ROUTE}${path}?${query}`;
}

function send<T>(url: string, method: 'POST' | 'PATCH', body: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const postPath = (group: string) => `/posts/${encodeURIComponent(group)}`;

export const postDetailUrl = (clientId: string, group: string) =>
  aiTeamUrl(clientId, postPath(group));

/** The picture of a saved slide, from 1. The version makes the browser load a changed one again. */
export function slideImageUrl(clientId: string, group: string, slide: number, version: string) {
  return aiTeamUrl(clientId, `${postPath(group)}/slides/${slide}`, { v: version });
}

export const teamSwitchUrl = (clientId: string) => aiTeamUrl(clientId, '/switch');

/** Admins only. It starts no work by itself. */
export function switchTeam(clientId: string, enabled: boolean): Promise<AiTeamSwitch> {
  return apiFetch(teamSwitchUrl(clientId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
}

export function addCompetitor(clientId: string, url: string): Promise<void> {
  return send(aiTeamUrl(clientId, '/competitors'), 'POST', { url });
}

export function removeCompetitor(clientId: string, id: string): Promise<void> {
  return apiFetch(aiTeamUrl(clientId, `/competitors/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  });
}

export function startResearch(
  clientId: string,
  { website, wish }: { website: string; wish: string }
): Promise<void> {
  return send(aiTeamUrl(clientId, '/research'), 'POST', {
    website: website.trim() || undefined,
    wish: wish.trim() || undefined,
  });
}

export function keepIdeas(clientId: string, kept: string[]): Promise<void> {
  return send(aiTeamUrl(clientId, '/research'), 'PATCH', { kept });
}

export interface QueueAnswer {
  queued: number;
  /** Why a post was left out, one line each. */
  skipped: string[];
}

export function makePosts(
  clientId: string,
  groups: string[],
  { format, wish }: { format?: MadeFormat; wish?: string } = {}
): Promise<QueueAnswer> {
  return send(aiTeamUrl(clientId, '/make'), 'POST', {
    groups: groups.slice(0, AI_TEAM_MAX_POSTS),
    format,
    wish: wish?.trim() || undefined,
  });
}

export function reviewPosts(clientId: string, groups: string[]): Promise<QueueAnswer> {
  return send(aiTeamUrl(clientId, '/review'), 'POST', {
    groups: groups.slice(0, AI_TEAM_MAX_POSTS),
  });
}

export function saveMadePost(
  clientId: string,
  group: string,
  /** The version these changes were made on. */
  version: string,
  changes: MadeChanges
): Promise<TeamPostDetail> {
  return send(postDetailUrl(clientId, group), 'PATCH', { ...changes, version });
}

/** Takes a post out of the work file. */
export function stopMaking(clientId: string, group: string): Promise<TeamPostDetail> {
  return send(aiTeamUrl(clientId, `${postPath(group)}/stop`), 'POST', {});
}

export function putInPost(
  clientId: string,
  group: string,
  version: string,
  replaceMedia: boolean
): Promise<TeamPostDetail> {
  return send(aiTeamUrl(clientId, `${postPath(group)}/use`), 'POST', { version, replaceMedia });
}

export function writeClientMessage(
  clientId: string,
  input: {
    kind: 'approval' | 'reply';
    language: ClientMessageLanguage;
    month: string;
    wish: string;
  }
): Promise<void> {
  return send(aiTeamUrl(clientId, '/message'), 'POST', {
    ...input,
    wish: input.wish.trim() || undefined,
  });
}

/**
 * It is sent now, or is not needed. Refused when somebody else wrote or sent one meanwhile, so call it
 * before sending; `done` false takes it back when the sending did not work.
 */
export function closeClientMessage(
  clientId: string,
  version: string,
  done = true
): Promise<{ version: string }> {
  return send(aiTeamUrl(clientId, '/message'), 'PATCH', { version, done });
}

export async function uploadWorkAnswers(clientId: string, file: File): Promise<AiTeamWorkImport> {
  if (file.size > AI_TEAM_MAX_FILE_BYTES) {
    throw new Error('This file is too large. Choose the answers file that Claude gave you.');
  }
  return apiFetch(aiTeamUrl(clientId, '/work'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: file,
  });
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/** The server puts a doubt about a fact at the top of a reply; such a text is not ready to go. */
export function hasOpenCheck(text: string): boolean {
  return /\[CHECK:/i.test(text);
}

/* ---------- Words on the screen ---------- */

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'muted';

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export const ROLE_STATES: Record<AiTeamRoleState['state'], { label: string; tone: Tone }> = {
  idle: { label: 'Nothing to do', tone: 'muted' },
  working: { label: 'Working', tone: 'info' },
  waits: { label: 'Waits for you', tone: 'warn' },
  done: { label: 'Done', tone: 'good' },
};

const STEPS: Record<TeamPostStep, { label: string; tone: Tone }> = {
  TO_MAKE: { label: 'To make', tone: 'muted' },
  MAKING: { label: 'Being made', tone: 'info' },
  TO_CHECK: { label: 'For you to check', tone: 'warn' },
  READY: { label: 'Ready for the client', tone: 'good' },
  AT_CLIENT: { label: 'With the client', tone: 'info' },
  CLIENT_ASKED_CHANGE: { label: 'Client asked for a change', tone: 'warn' },
  APPROVED: { label: 'Approved', tone: 'good' },
  SCHEDULED: { label: 'Scheduled', tone: 'good' },
  PUBLISHED: { label: 'Published', tone: 'good' },
  ON_HOLD: { label: 'On hold, a fact is missing', tone: 'warn' },
  FAILED: { label: 'Did not work', tone: 'bad' },
};

/** Where a post is now. "Being made" says more when we know more. */
export function stepOf(post: Pick<TeamPostItem, 'step' | 'made'>): { label: string; tone: Tone } {
  const step = STEPS[post.step];
  // A script went into the notes; the video itself is still to be filmed.
  if (post.step === 'TO_MAKE' && post.made?.state === 'ACCEPTED') {
    return { label: 'Script is in the post, add the video', tone: 'info' };
  }
  if (post.step !== 'MAKING') return step;
  if (post.made?.state === 'QUEUED') return { ...step, label: 'Waits for its turn' };
  if (post.made?.state === 'NEEDS_ANSWER') return { ...step, label: 'Waits for the work file' };
  return step;
}

export function isBusy(job: Pick<TeamJobInfo, 'state'> | null | undefined): boolean {
  return job?.state === 'QUEUED' || job?.state === 'RUNNING';
}

/** Something runs now, so the page looks again every few seconds. */
export function isTeamBusy(overview: AiTeamOverview): boolean {
  return (
    isBusy(overview.research?.job) ||
    isBusy(overview.message?.job) ||
    overview.posts.some((post) => isBusy(post.made) || isBusy(post.review)) ||
    // The planner drafts the month outside the jobs above.
    overview.roles.some(({ role, state }) => role === 'PLANNER' && state === 'working')
  );
}

export function findingCounts(findings: readonly Pick<ReviewFinding, 'weight'>[]) {
  const must = findings.filter((finding) => finding.weight === 'must').length;
  return { must, look: findings.length - must };
}

/** "2 to fix, 1 to look at" or "Nothing found" */
export function findingsLabel({ must, look }: { must: number; look: number }): string {
  const parts = [
    ...(must > 0 ? [`${must} to fix`] : []),
    ...(look > 0 ? [`${look} to look at`] : []),
  ];
  return parts.join(', ') || 'Nothing found';
}

/** What the reviewer says about a post, for its row; null when it was not asked. */
export function reviewLabel(review: TeamPostItem['review']): { label: string; tone: Tone } | null {
  if (!review) return null;
  switch (review.state) {
    case 'QUEUED':
    case 'RUNNING':
      return { label: 'Reviewer is looking', tone: 'info' };
    case 'NEEDS_ANSWER':
      return { label: 'Review waits for the work file', tone: 'muted' };
    case 'FAILED':
      return { label: 'Review did not work', tone: 'bad' };
    default:
      if (review.outdated) return { label: 'Changed since the review', tone: 'muted' };
      return {
        label: findingsLabel(review),
        tone: review.must > 0 ? 'bad' : review.look > 0 ? 'warn' : 'good',
      };
  }
}

/** "$0.02"; an amount under a cent is not shown as nothing: "$0.002". */
export function usd(amount: number): string {
  if (amount > 0 && amount < 0.01) return `$${Math.max(amount, 0.001).toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}

/** What a press costs, said before the press. */
export function costLine(
  count: number,
  postUsd: number,
  key: { aiReady: boolean; clientKey: boolean }
): string {
  if (!key.aiReady) {
    return 'This client has no AI key, so the work goes into the work file. No cost.';
  }
  return `About ${usd(postUsd * count)} for ${plural(count, 'post')}, on ${keyOwner(key)}.`;
}

/** Who pays, in words. */
export function keyOwner({ clientKey }: { clientKey: boolean }): string {
  return clientKey ? 'the client’s own AI key' : 'the AI key of your workspace';
}

/** "Mon, 4 Jan, 6:30 pm" on the clock of the workspace. */
export function postDateLabel(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
}

/** A page that was read, as a link that is safe to show: "example.com/pricing". */
export function pageLink(address: string): { href: string; label: string } | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = url.pathname.replace(/\/$/, '');
  return { href: url.href, label: `${url.hostname.replace(/^www\./, '')}${path}` };
}

/* ---------- Which posts can be picked ---------- */

/** The maker may make this post, or make it again. */
export function canMake(post: TeamPostItem): boolean {
  return post.locked === null && !isBusy(post.made) && post.made?.state !== 'NEEDS_ANSWER';
}

/** Never made and nothing to show: what "Make all that are missing" takes. */
export function isMissing(post: TeamPostItem): boolean {
  return canMake(post) && !post.hasMedia && (post.made === null || post.made.state === 'FAILED');
}

/** There is something for the reviewer to look at, and it can still be changed. */
export function canReview(post: TeamPostItem): boolean {
  if (post.step === 'PUBLISHED' || post.step === 'SCHEDULED') return false;
  if (isBusy(post.made) || isBusy(post.review) || post.review?.state === 'NEEDS_ANSWER') {
    return false;
  }
  return post.hasMedia || post.made?.state === 'READY' || post.made?.state === 'ACCEPTED';
}

export const POST_FILTERS = ['all', 'missing', 'check', 'mistakes'] as const;
export type PostFilter = (typeof POST_FILTERS)[number];

export const POST_FILTER_LABELS: Record<PostFilter, string> = {
  all: 'All',
  missing: 'Missing',
  check: 'For you to check',
  mistakes: 'Mistakes found',
};

export function matchesFilter(post: TeamPostItem, filter: PostFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'missing':
      return isMissing(post);
    case 'check':
      return post.step === 'TO_CHECK' || post.step === 'CLIENT_ASKED_CHANGE';
    case 'mistakes':
      return post.review !== null && !post.review.outdated && post.review.must > 0;
  }
}

/* ---------- The reviewer's findings as a wish for the maker ---------- */

function sentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return /[.!?।]$/.test(clean) || !clean ? clean : `${clean}.`;
}

/**
 * The findings in words the maker can work with, the ones to fix first. A wish has a limit, so
 * whole findings are left out instead of cutting one in the middle; `leftOut` says how many.
 */
export function wishFromFindings(findings: readonly ReviewFinding[]): {
  wish: string;
  leftOut: number;
} {
  const ordered = [
    ...findings.filter((finding) => finding.weight === 'must'),
    ...findings.filter((finding) => finding.weight === 'look'),
  ];
  let wish = 'Fix only this:';
  let used = 0;
  for (const { slide, problem, fix } of ordered) {
    const place = slide > 0 ? `Slide ${slide}` : 'Caption or whole post';
    const line = `\n- ${place}: ${sentence(problem)} ${sentence(fix)}`.trimEnd();
    if (wish.length + line.length > MADE_LIMITS.wish) {
      // One very long finding is still better than an empty wish.
      if (used === 0) {
        wish = `${(wish + line).slice(0, MADE_LIMITS.wish - 1)}…`;
        used = 1;
      }
      break;
    }
    wish += line;
    used += 1;
  }
  return { wish, leftOut: ordered.length - used };
}

/* ---------- A person's own edits ---------- */

export interface SlideDraft {
  key: string;
  /** Number of the saved slide it comes from, for its picture and findings; null for a new one. */
  saved: number | null;
  slide: TeamSlide;
}

/** What is on screen while a person changes a made post. */
export interface MadeDraft {
  /** `updatedAt` of the version it started from. */
  version: string;
  slides: SlideDraft[];
  reel: TeamReelScript | null;
  caption: string;
  /** As typed: "#one #two". */
  hashtags: string;
}

export interface MadeChanges {
  look?: SlideLook;
  slides?: TeamSlide[];
  reel?: TeamReelScript;
  caption?: string;
  hashtags?: string[];
}

export function draftOf(made: MadePost, version: string): MadeDraft {
  return {
    version,
    slides: made.slides.map((slide, index) => ({
      key: `saved-${index + 1}`,
      saved: index + 1,
      slide,
    })),
    reel: made.reel,
    caption: made.caption,
    hashtags: hashtagText(made.hashtags),
  };
}

export function hashtagText(tags: readonly string[]): string {
  return tags.map((tag) => `#${tag.replace(/^#+/, '')}`).join(' ');
}

/** "#one, two  #ONE" → ["#one", "#two"] */
export function parseHashtags(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[\s,#]+/)
    .filter((tag) => {
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((tag) => `#${tag}`);
}

function cleanSlide(slide: TeamSlide): TeamSlide {
  return { ...slide, items: slide.items.map((item) => item.trim()).filter(Boolean) };
}

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** Only what differs from the saved version, or null when nothing does. */
export function changesOf(draft: MadeDraft, made: MadePost): MadeChanges | null {
  const changes: MadeChanges = {};
  const slides = draft.slides.map(({ slide }) => cleanSlide(slide));
  if (!same(slides, made.slides.map(cleanSlide))) changes.slides = slides;
  if (draft.reel && !same(draft.reel, made.reel)) changes.reel = draft.reel;
  if (draft.caption !== made.caption) changes.caption = draft.caption;
  const hashtags = parseHashtags(draft.hashtags);
  if (!same(hashtags, parseHashtags(made.hashtags.join(' ')))) changes.hashtags = hashtags;
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Why the changes cannot be saved yet, in words; null when they can. */
export function draftProblem(draft: MadeDraft): string | null {
  // A slide without a title shows its text in that place.
  const empty = draft.slides.findIndex(({ slide }) => !slide.title.trim() && !slide.text.trim());
  if (empty >= 0) return `Slide ${empty + 1} needs a title.`;
  if (parseHashtags(draft.hashtags).length > MADE_LIMITS.hashtags) {
    return `Use at most ${MADE_LIMITS.hashtags} hashtags.`;
  }
  return null;
}

/** The picture of this slide is older than its words. */
export function isSlideChanged({ saved, slide }: SlideDraft, made: MadePost): boolean {
  const before = saved === null ? undefined : made.slides[saved - 1];
  return !before || !same(cleanSlide(slide), cleanSlide(before));
}

export function moveSlide(slides: readonly SlideDraft[], from: number, to: number): SlideDraft[] {
  const next = [...slides];
  if (from === to || !next[from] || !next[to]) return next;
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** A post keeps at least one slide. */
export function removeSlide(slides: readonly SlideDraft[], index: number): SlideDraft[] {
  return slides.length <= 1 ? [...slides] : slides.filter((_, position) => position !== index);
}

export const EMPTY_SLIDE: TeamSlide = {
  layout: 'point',
  label: '',
  title: '',
  highlight: '',
  text: '',
  items: [],
  leftLabel: '',
  leftText: '',
  rightLabel: '',
  rightText: '',
};

/** A new empty slide after the one on screen, up to the limit of Instagram and Facebook. */
export function addSlide(
  slides: readonly SlideDraft[],
  after: number,
  key: string = crypto.randomUUID()
): SlideDraft[] {
  if (slides.length >= SLIDE_LIMITS.slides) return [...slides];
  const next = [...slides];
  next.splice(after + 1, 0, { key, saved: null, slide: EMPTY_SLIDE });
  return next;
}

/** Findings about one saved slide; 0 is the caption or the whole post. */
export function findingsFor(
  findings: readonly ReviewFinding[],
  slide: number | null
): ReviewFinding[] {
  return slide === null ? [] : findings.filter((finding) => finding.slide === slide);
}

/** The script as plain text, for a chat or a shot list. */
export function reelScriptText({ hook, scenes, voiceover, cta }: TeamReelScript): string {
  return [
    `Hook: ${hook}`,
    ...scenes.map(
      ({ timecode, visual, onScreenText }, index) =>
        `Scene ${index + 1} (${timecode}): ${visual}${onScreenText ? `\nOn screen: ${onScreenText}` : ''}`
    ),
    `Voice: ${voiceover}`,
    `Call to action: ${cta}`,
  ].join('\n\n');
}
