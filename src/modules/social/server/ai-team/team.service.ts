import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  AI_TEAM_MONTHS,
  COMPETITOR_SITES_MAX,
  type ClientMessageLanguage,
  type MadeFormat,
} from '../../config/ai-team';
import type {
  AiTeamOverview,
  AiTeamRoleState,
  AiTeamWaiting,
  MadePost,
  PostReview,
  TeamMessage,
  TeamPostDetail,
  TeamPostItem,
  TeamPostStep,
  TeamResearch,
} from '../../types/ai-team';
import { aiSettingsService } from '../ai/ai-settings.service';
import { resolveBrandVisuals } from '../ai/branded-template.service';
import { registrableHost } from '../ai/brand-research.site';
import { monthRange, nextMonths } from '../ai/campaign-theme.weeks';
import { costFromTokenSums, startOfUtcMonth } from '../ai/claude.client';
import { textKey } from '../ai/post-helper.service';
import { planService } from '../billing/plan.service';
import { chatTabLevel } from '../client-chat/client-chat.service';
import { mediaService } from '../media/media.service';
import type { BrandVisuals } from '../media/template-renderer';
import { postService } from '../posts/post.service';
import { captionWithTags, guessFormat, reelNotes, slideAlt } from './make.prompt';
import { approvalMessage } from './message.prompt';
import { renderSlide } from './slides/render-slide';
import {
  asJson,
  isStale,
  failJob,
  loadActiveJobs,
  MESSAGE_SUBJECT,
  replaceJob,
  RESEARCH_SUBJECT,
  saveJob,
  startJobs,
  toJobInfo,
  type TeamJob,
  type TeamTenant,
} from './team-jobs';
import { loadLastResearch } from './research.store';
import { AI_TEAM_IS_OFF } from './team-switch.service';
import { currentMade, loadTeamPosts, reviewSubject, subjectKey, type TeamPost } from './team-posts';
import { startReview } from './team-run.service';
import type { EditMadeBody } from './team.schema';

const CHANGED_MEANWHILE = 'Someone changed this in the meantime. Look at it again.';

interface TeamClient extends TeamTenant {
  name: string;
  timeZone: string;
  chatOpen: boolean;
  scope: ClientScope;
}

/** The team always works for one client, whoever asks, and only where an admin switched it on. */
export async function loadTeamClient(scope: ClientScope): Promise<TeamClient> {
  const { organizationId } = scope;
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Select one client first');
  const [customer, organization] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { name: true, portalTabs: true, aiTeamEnabled: true },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
  ]);
  if (!customer) throw new HttpError(404, 'Client not found');
  if (!customer.aiTeamEnabled) throw new HttpError(403, AI_TEAM_IS_OFF);
  return {
    organizationId,
    customerId,
    name: customer.name,
    timeZone: resolveTimeZone(organization?.timeZone),
    chatOpen: chatTabLevel(customer.portalTabs) !== 'off',
    scope: { organizationId, customerIds: [customerId] },
  };
}

const aiReadyFor = ({ scope }: TeamClient) =>
  aiSettingsService.isTextConfigured(scope).catch(() => false);

function monthLabel(month: string, language: ClientMessageLanguage = 'english'): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(
    language === 'hindi' ? 'hi-IN' : 'en-IN',
    { month: 'long', timeZone: 'UTC' }
  );
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

// ------------------------------------------------------------------------------------ posts

function stepOf(post: TeamPost, made: TeamJob | undefined, aiReady: boolean): TeamPostStep {
  if (post.state === 'PUBLISHED') return 'PUBLISHED';
  if (post.state === 'ERROR') return 'FAILED';
  if (post.state === 'QUEUE') return 'SCHEDULED';
  if (post.approvalStep === 'APPROVED') return 'APPROVED';
  if (post.approvalStep === 'CLIENT') return 'AT_CLIENT';
  if (post.locked?.includes('[HOLD]')) return 'ON_HOLD';
  // A key was added since: that work is started again, not answered in a file.
  const isDropped = made?.status === 'NEEDS_ANSWER' && aiReady;
  if (made && !isStale(made) && !isDropped) {
    if (made.status === 'READY') return 'TO_CHECK';
    if (made.status !== 'ACCEPTED' && made.status !== 'FAILED') return 'MAKING';
  }
  if (post.approvalStep === 'REJECTED') return 'CLIENT_ASKED_CHANGE';
  if (post.media.length > 0) return 'READY';
  return made && made.status !== 'ACCEPTED' ? 'FAILED' : 'TO_MAKE';
}

function toItem(
  post: TeamPost,
  made: TeamJob | undefined,
  review: TeamJob | undefined,
  aiReady: boolean
): TeamPostItem {
  const asked = (made?.request as { format?: MadeFormat } | null)?.format;
  const findings = (review?.output as unknown as PostReview | null)?.findings ?? [];
  const must = findings.filter((finding) => finding.weight === 'must').length;
  const current = subjectKey(reviewSubject(post, currentMade(post, made)), post.media);
  return {
    group: post.group,
    title: post.title,
    publishDate: post.publishDate.toISOString(),
    channels: post.channels,
    step: stepOf(post, made, aiReady),
    format: asked ?? guessFormat(post.content, post.brief),
    hasMedia: post.media.length > 0,
    locked: post.locked,
    made: made
      ? toJobInfo(made, {
          aiReady,
          outdated: Boolean(made.output) && made.textKey !== textKey(post.content),
        })
      : null,
    review: review
      ? {
          ...toJobInfo(review, {
            aiReady,
            outdated: Boolean(review.output) && review.textKey !== current,
          }),
          must,
          look: findings.length - must,
        }
      : null,
  };
}

async function loadItems(client: TeamClient, posts: readonly TeamPost[], aiReady: boolean) {
  const groups = posts.map((post) => post.group);
  const [made, reviews] = await Promise.all([
    loadActiveJobs(client, 'MAKE', groups),
    loadActiveJobs(client, 'REVIEW', groups),
  ]);
  return posts.map((post) => toItem(post, made.get(post.group), reviews.get(post.group), aiReady));
}

async function findPost(client: TeamClient, group: string): Promise<TeamPost> {
  const [post] = await loadTeamPosts(client, { group });
  if (!post) throw new HttpError(404, 'Post not found');
  return post;
}

/** `version`: what the person had on screen. */
async function findMade(client: TeamClient, group: string, version?: string) {
  const job = (await loadActiveJobs(client, 'MAKE', [group])).get(group);
  if (!job?.output || !['READY', 'ACCEPTED'].includes(job.status)) {
    throw new HttpError(404, 'Nothing was made for this post yet');
  }
  if (version && job.updatedAt.getTime() !== new Date(version).getTime()) {
    throw new HttpError(409, CHANGED_MEANWHILE);
  }
  return { job, made: job.output as unknown as MadePost };
}

async function detail(client: TeamClient, group: string): Promise<TeamPostDetail> {
  const [post, aiReady, madeJobs, reviews] = await Promise.all([
    findPost(client, group),
    aiReadyFor(client),
    loadActiveJobs(client, 'MAKE', [group]),
    loadActiveJobs(client, 'REVIEW', [group]),
  ]);
  const made = madeJobs.get(group);
  const review = reviews.get(group);
  return {
    ...toItem(post, made, review, aiReady),
    content: post.content,
    brief: post.brief,
    media: post.media.map(({ url, type, alt }) => ({ url, type, alt })),
    madePost:
      made && ['READY', 'ACCEPTED'].includes(made.status)
        ? (made.output as unknown as MadePost)
        : null,
    reviewResult: review?.status === 'READY' ? (review.output as unknown as PostReview) : null,
  };
}

// --------------------------------------------------------------------------------- pictures

/** Drawing takes the processor; more at once would slow down everybody on a small server. */
const DRAW_AT_ONCE = 2;
const lanes: Promise<unknown>[] = Array.from({ length: DRAW_AT_ONCE }, () => Promise.resolve());
let nextLane = 0;
function inTurn<T>(draw: () => Promise<T>): Promise<T> {
  const lane = nextLane;
  nextLane = (nextLane + 1) % DRAW_AT_ONCE;
  const turn = lanes[lane].then(draw);
  lanes[lane] = turn.catch(() => undefined);
  return turn;
}

const BRAND_CACHE_MS = 60_000;
const brandCache = new Map<string, { until: number; brand: Promise<BrandVisuals> }>();

/** The logo comes from the client's website; ten slides must not load it ten times. */
function brandOf(client: TeamClient): Promise<BrandVisuals> {
  const cached = brandCache.get(client.customerId);
  if (cached && cached.until > Date.now()) return cached.brand;
  const brand = resolveBrandVisuals(client.scope);
  brand.catch(() => brandCache.delete(client.customerId));
  if (brandCache.size > 200) brandCache.clear();
  brandCache.set(client.customerId, { until: Date.now() + BRAND_CACHE_MS, brand });
  return brand;
}

async function uploadSlides(client: TeamClient, made: MadePost): Promise<string[]> {
  const brand = await brandOf(client);
  const slug = brand.brandName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const stamp = new Date().toISOString().slice(0, 10);
  const ids: string[] = [];
  try {
    for (const [index, slide] of made.slides.entries()) {
      const png = await inTurn(() =>
        renderSlide({ slide, index, total: made.slides.length, look: made.look, brand })
      );
      const item = await mediaService.upload({
        scope: client.scope,
        fileName: `${slug || 'brand'}-${stamp}-${index + 1}.png`,
        body: new Blob([new Uint8Array(png)]).stream(),
        declaredSize: png.byteLength,
        alt: made.altTexts[index] || slideAlt(slide),
      });
      ids.push(item.id);
    }
    return ids;
  } catch (error) {
    await removePictures(client, ids);
    throw error;
  }
}

/** Half a carousel in the library helps nobody. */
async function removePictures(client: TeamClient, ids: readonly string[]) {
  for (const id of ids) await mediaService.remove(client.scope, id).catch(() => undefined);
}

// ------------------------------------------------------------------------------------- cost

/** Drawing and uploading ten slides takes less. */
const USE_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const COST_DAYS = 30;
/** Enough posts to go by what they really cost. */
const COST_MIN_POSTS = 3;
/** Tokens of making and checking one post, thinking included, until there are real numbers. */
const TYPICAL_POST = {
  inputTokens: 8_000,
  outputTokens: 6_000,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

async function loadCost(client: TeamClient, aiReady: boolean): Promise<AiTeamOverview['cost']> {
  const { organizationId, customerId } = client;
  const sums = (since: Date, features: string[] | null) =>
    prisma.socialAiUsage.groupBy({
      by: ['model'],
      where: {
        organizationId,
        customerId,
        createdAt: { gte: since },
        feature: features ? { in: features } : { startsWith: 'team-' },
      },
      _sum: {
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
      },
      _count: { _all: true },
    });
  const recent = new Date(Date.now() - COST_DAYS * DAY_MS);
  const [month, posts, made] = await Promise.all([
    sums(startOfUtcMonth(), null),
    sums(recent, ['team-make', 'team-review']),
    prisma.socialAiUsage.count({
      where: { organizationId, customerId, feature: 'team-make', createdAt: { gte: recent } },
    }),
  ]);
  const total = (rows: typeof month) =>
    rows.reduce((sum, row) => sum + costFromTokenSums(row.model, row._sum), 0);
  let postUsd = 0;
  if (made >= COST_MIN_POSTS) postUsd = total(posts) / made;
  else if (aiReady) {
    const { model } = await aiSettingsService.resolveTextConfig(client.scope);
    postUsd = costFromTokenSums(model, TYPICAL_POST);
  }
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  return { monthUsd: round(total(month)), postUsd: round(postUsd) };
}

// ----------------------------------------------------------------------------------- overview

/** One line per role, and what waits for a person, from the state of the work. */
export function describeTeam(input: {
  month: string;
  posts: readonly TeamPostItem[];
  research: AiTeamOverview['research'];
  competitors: number;
  isPlanning: boolean;
  themeTitle: string | null;
  message: AiTeamOverview['message'];
  clientWaits: boolean;
  /** False: no AI key, so the reviewer had only its fixed rules. */
  aiReady: boolean;
}): { roles: AiTeamRoleState[]; waiting: AiTeamWaiting[] } {
  const { posts, research, message, isPlanning, clientWaits } = input;
  const month = monthLabel(input.month);
  const waiting: AiTeamWaiting[] = [];
  const isBusy = (job: { state: string } | null | undefined) =>
    job?.state === 'QUEUED' || job?.state === 'RUNNING';
  const byStep = (step: TeamPostStep) => posts.filter((post) => post.step === step).length;

  const researcher = ((): Omit<AiTeamRoleState, 'role'> => {
    if (isBusy(research?.job)) return { state: 'working', line: 'Reading the websites' };
    if (research?.job.state === 'NEEDS_ANSWER')
      return { state: 'waits', line: 'Waits for the work file' };
    if (research?.job.state === 'FAILED') return { state: 'waits', line: 'Could not finish' };
    const ideas = research?.result?.ideas ?? [];
    const kept = ideas.filter((idea) => idea.kept).length;
    if (kept)
      return { state: 'done', line: `${plural(kept, 'idea')} given to the planner and maker` };
    if (ideas.length) {
      waiting.push({
        role: 'RESEARCHER',
        text: `Pick from ${plural(ideas.length, 'idea')} of the research.`,
      });
      return { state: 'waits', line: `${plural(ideas.length, 'idea')} to look at` };
    }
    if (research?.result) return { state: 'done', line: 'Research is done, no new ideas' };
    return {
      state: 'idle',
      line: input.competitors ? 'Ready to read the websites' : 'Add a competitor to start',
    };
  })();

  const planner = ((): Omit<AiTeamRoleState, 'role'> => {
    if (isPlanning) return { state: 'working', line: `Writing the drafts for ${month}` };
    if (posts.length === 0) return { state: 'idle', line: `${month} has no posts yet` };
    return {
      state: 'done',
      line: `${plural(posts.length, 'post')} in ${month}${input.themeTitle ? `, theme "${input.themeTitle}"` : ''}`,
    };
  })();

  const makingNow = posts.filter((post) => isBusy(post.made)).length;
  const fileMade = posts.filter((post) => post.made?.state === 'NEEDS_ANSWER').length;
  const toCheck = byStep('TO_CHECK');
  const toMake = posts.filter((post) => !post.locked && !post.hasMedia && !post.made).length;
  const failed = posts.filter((post) => !post.locked && post.made?.state === 'FAILED').length;
  if (toCheck) {
    waiting.push({
      role: 'MAKER',
      text: `Look at ${plural(toCheck, 'finished post')} and use ${toCheck === 1 ? 'it' : 'them'} or ask for a change.`,
    });
  }
  const maker = ((): Omit<AiTeamRoleState, 'role'> => {
    if (makingNow) return { state: 'working', line: `Making ${plural(makingNow, 'post')}` };
    if (toCheck) return { state: 'waits', line: `${plural(toCheck, 'post')} for you to check` };
    if (fileMade) return { state: 'waits', line: `${plural(fileMade, 'post')} in the work file` };
    if (failed) return { state: 'waits', line: `${plural(failed, 'post')} did not work` };
    if (toMake) return { state: 'idle', line: `${plural(toMake, 'post')} still to make` };
    return {
      state: posts.length ? 'done' : 'idle',
      line: posts.length ? 'Nothing left to make' : 'Waits for a plan',
    };
  })();

  const open = posts.filter((post) => !post.locked && post.review && !post.review.outdated);
  const checking = posts.filter((post) => isBusy(post.review)).length;
  const wrong = open.filter((post) => post.review!.must > 0).length;
  const checked = open.filter((post) => post.review!.state === 'READY').length;
  if (wrong) {
    waiting.push({
      role: 'REVIEWER',
      text: `${plural(wrong, 'post has', 'posts have')} something to fix before the client sees ${wrong === 1 ? 'it' : 'them'}.`,
    });
  }
  const rulesOnly = input.aiReady ? '' : ' by the fixed rules only';
  const reviewer = ((): Omit<AiTeamRoleState, 'role'> => {
    if (checking) return { state: 'working', line: `Checking ${plural(checking, 'post')}` };
    if (wrong) return { state: 'waits', line: `${plural(wrong, 'post')} with something to fix` };
    if (checked)
      return {
        state: 'done',
        line: `${plural(checked, 'post')} checked${rulesOnly}, nothing to fix`,
      };
    return { state: 'idle', line: 'Checks each post after the maker' };
  })();

  const asked = byStep('CLIENT_ASKED_CHANGE');
  // Those with a mistake are in the list of the reviewer.
  const ready = posts.filter(
    (post) => post.step === 'READY' && !(post.review && !post.review.outdated && post.review.must)
  ).length;
  if (asked) {
    waiting.push({
      role: 'MAKER',
      text: `The client asked for a change on ${plural(asked, 'post')}.`,
    });
  }
  if (clientWaits)
    waiting.unshift({
      role: 'CLIENT_HELPER',
      text: 'The client wrote in the chat and waits for an answer.',
    });
  if (message?.job.state === 'READY') {
    waiting.push({
      role: 'CLIENT_HELPER',
      text: 'A message for the client is written. Read it and send it.',
    });
  } else if (ready) {
    waiting.push({
      role: 'CLIENT_HELPER',
      text: `${plural(ready, 'post is', 'posts are')} ready to go to the client.`,
    });
  }
  const helper = ((): Omit<AiTeamRoleState, 'role'> => {
    if (isBusy(message?.job)) return { state: 'working', line: 'Writing a message' };
    if (clientWaits) return { state: 'waits', line: 'The client waits for an answer' };
    if (message?.job.state === 'READY')
      return { state: 'waits', line: 'A message is ready to send' };
    if (message?.job.state === 'NEEDS_ANSWER')
      return { state: 'waits', line: 'Waits for the work file' };
    if (ready) return { state: 'waits', line: `${plural(ready, 'post')} ready for the client` };
    const withClient = byStep('AT_CLIENT');
    if (withClient) return { state: 'done', line: `${plural(withClient, 'post')} with the client` };
    return { state: 'idle', line: 'Nothing to send yet' };
  })();

  return {
    roles: [
      { role: 'RESEARCHER', ...researcher },
      { role: 'PLANNER', ...planner },
      { role: 'MAKER', ...maker },
      { role: 'REVIEWER', ...reviewer },
      { role: 'CLIENT_HELPER', ...helper },
    ],
    waiting,
  };
}

/** For the agency only: nothing of this may be shown in the client portal. */
export const teamService = {
  /** `canChat`: this person may read the client's chat. */
  async overview(
    scope: ClientScope,
    wantedMonth: string | null,
    canChat: boolean
  ): Promise<AiTeamOverview> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const now = new Date();
    const months = nextMonths(now, timeZone, AI_TEAM_MONTHS);
    const { end } = monthRange(months[0], timeZone);
    // In the last week of a month people work on the next one.
    const usual = end.getTime() - now.getTime() < 7 * DAY_MS ? months[1] : months[0];
    const month = wantedMonth && months.includes(wantedMonth) ? wantedMonth : usual;
    const range = monthRange(month, timeZone);

    const [
      aiReady,
      posts,
      competitors,
      researchJobs,
      messageJobs,
      theme,
      lastChat,
      waitingForFile,
      lastResearch,
      clientKey,
    ] = await Promise.all([
      aiReadyFor(client),
      loadTeamPosts(client, { publishDate: { gte: range.start, lt: range.end } }),
      prisma.socialCompetitorSite.findMany({
        where: { organizationId, customerId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, url: true },
      }),
      loadActiveJobs(client, 'RESEARCH', [RESEARCH_SUBJECT]),
      loadActiveJobs(client, 'MESSAGE', [MESSAGE_SUBJECT]),
      prisma.socialCampaignTheme.findFirst({
        where: { organizationId, customerId, month, status: 'ACTIVE' },
        select: { title: true, draftStatus: true, updatedAt: true },
      }),
      canChat && client.chatOpen
        ? prisma.socialClientMessage.findFirst({
            where: { organizationId, customerId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { senderType: true },
          })
        : null,
      prisma.socialAiTeamJob.count({
        where: { organizationId, customerId, status: 'NEEDS_ANSWER', activeKey: { not: null } },
      }),
      loadLastResearch(client),
      aiSettingsService.isClientOwnedTextConfigured(client.scope).catch(() => false),
    ]);
    const [items, cost] = await Promise.all([
      loadItems(client, posts, aiReady),
      loadCost(client, aiReady),
    ]);

    const researchJob = researchJobs.get(RESEARCH_SUBJECT);
    const research = researchJob
      ? {
          job: toJobInfo(researchJob, { outdated: false, aiReady }),
          // Until a new one is done, the last one stays on screen.
          result: (lastResearch?.output ?? null) as unknown as TeamResearch | null,
          readAt: lastResearch?.createdAt.toISOString() ?? null,
        }
      : null;
    const messageJob = messageJobs.get(MESSAGE_SUBJECT);
    // A reply is made from the chat, so it is for those who may read the chat.
    const isReply = (messageJob?.request as { kind?: string } | undefined)?.kind === 'reply';
    const message =
      messageJob && (canChat || !isReply)
        ? {
            job: toJobInfo(messageJob, { outdated: false, aiReady }),
            result: messageJob.output as unknown as TeamMessage | null,
          }
        : null;
    const clientWaits = lastChat?.senderType === 'CLIENT';
    const isPlanning =
      theme?.draftStatus === 'RUNNING' &&
      now.getTime() - theme.updatedAt.getTime() < 30 * 60 * 1000;

    return {
      client: { id: customerId, name: client.name },
      aiReady,
      clientKey,
      canChat,
      month,
      months,
      timeZone,
      ...describeTeam({
        month,
        posts: items,
        research,
        competitors: competitors.length,
        isPlanning,
        themeTitle: theme?.title ?? null,
        message,
        clientWaits,
        aiReady,
      }),
      competitors,
      research,
      posts: items,
      message,
      chatOpen: client.chatOpen && canChat,
      clientWaits,
      waitingForFile: aiReady ? 0 : waitingForFile,
      cost,
    };
  },

  async detail(scope: ClientScope, group: string): Promise<TeamPostDetail> {
    return detail(await loadTeamClient(scope), group);
  },

  async addCompetitor(scope: ClientScope, { url, name }: { url: string; name?: string }) {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId } = client;
    const host = registrableHost(new URL(url).hostname);
    if (
      (await prisma.socialCompetitorSite.count({ where: { organizationId, customerId } })) >=
      COMPETITOR_SITES_MAX
    ) {
      throw new HttpError(409, `At most ${COMPETITOR_SITES_MAX} competitors. Remove one first.`);
    }
    try {
      await prisma.socialCompetitorSite.create({
        data: {
          organizationId,
          customerId,
          url,
          host: host.slice(0, 190),
          name: name || host.slice(0, 100),
        },
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === 'P2002') {
        throw new HttpError(409, 'This website is already in the list.');
      }
      throw error;
    }
  },

  async removeCompetitor(scope: ClientScope, id: string): Promise<void> {
    const { organizationId, customerId } = await loadTeamClient(scope);
    await prisma.socialCompetitorSite.deleteMany({ where: { id, organizationId, customerId } });
  },

  async startResearch(
    scope: ClientScope,
    { website, wish }: { website?: string; wish?: string },
    userId: string
  ): Promise<void> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const own = { organizationId: client.organizationId, customerId: client.customerId };
    const [sites, accounts] = await Promise.all([
      prisma.socialCompetitorSite.count({ where: own }),
      prisma.socialCompetitor.count({ where: own }),
    ]);
    if (sites + accounts === 0) throw new HttpError(400, 'Add the website of a competitor first.');
    const id = await replaceJob(
      client,
      {
        kind: 'RESEARCH',
        subject: RESEARCH_SUBJECT,
        request: { website: website ?? null, wish: wish || null },
      },
      userId
    );
    if (!id) throw new HttpError(409, 'The researcher is still working.');
    await startJobs([id]);
  },

  /** Ends work that does not end by itself; the version from before comes back. */
  async stop(scope: ClientScope, group: string): Promise<TeamPostDetail> {
    const client = await loadTeamClient(scope);
    const job = (await loadActiveJobs(client, 'MAKE', [group])).get(group);
    if (job && (job.status === 'NEEDS_ANSWER' || isStale(job))) {
      await failJob(
        job.id,
        job.status === 'NEEDS_ANSWER' ? 'Taken out of the work file.' : 'It stopped halfway.'
      );
    }
    return detail(client, group);
  },

  async keepIdeas(scope: ClientScope, kept: readonly string[]): Promise<void> {
    const client = await loadTeamClient(scope);
    const job = await loadLastResearch(client);
    const research = job?.output as unknown as TeamResearch | null | undefined;
    if (!job || !research) throw new HttpError(404, 'There is no research yet');
    const ideas = research.ideas.map((idea) => ({ ...idea, kept: kept.includes(idea.id) }));
    const { count } = await prisma.socialAiTeamJob.updateMany({
      where: { id: job.id, updatedAt: job.updatedAt },
      data: { output: asJson({ ...research, ideas }) },
    });
    if (count === 0) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
  },

  async make(
    scope: ClientScope,
    { groups, format, wish }: { groups: string[]; format?: MadeFormat; wish?: string },
    userId: string
  ): Promise<{ queued: number; skipped: string[] }> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const posts = await loadTeamPosts(client, { group: { in: groups } });
    const earlier = await loadActiveJobs(client, 'MAKE', groups);
    const skipped: string[] = [];
    const ids: string[] = [];
    for (const post of posts) {
      if (post.locked || !post.content.trim()) {
        skipped.push(`${post.title}: ${post.locked ?? 'Write the idea of the post first.'}`);
        continue;
      }
      const before = earlier.get(post.group)?.request as { format?: MadeFormat } | undefined;
      const id = await replaceJob(
        client,
        {
          kind: 'MAKE',
          subject: post.group,
          request: {
            format: format ?? before?.format ?? guessFormat(post.content, post.brief),
            wish: wish || null,
          },
          textKey: textKey(post.content),
        },
        userId
      );
      if (id) ids.push(id);
      else skipped.push(`${post.title}: The maker is still working on it.`);
    }
    await startJobs(ids);
    return { queued: ids.length, skipped };
  },

  async review(
    scope: ClientScope,
    groups: string[],
    userId: string
  ): Promise<{ queued: number; skipped: string[] }> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const skipped: string[] = [];
    let queued = 0;
    for (const post of await loadTeamPosts(client, { group: { in: groups } })) {
      if (post.state !== 'DRAFT') skipped.push(`${post.title}: ${post.locked}`);
      else if (await startReview(client, post.group, userId)) queued += 1;
      else skipped.push(`${post.title}: The reviewer is still looking at it.`);
    }
    return { queued, skipped };
  },

  /** A person's own changes. The reviewer has not seen them, so its findings are from before. */
  async edit(scope: ClientScope, group: string, body: EditMadeBody): Promise<TeamPostDetail> {
    const client = await loadTeamClient(scope);
    const post = await findPost(client, group);
    if (post.locked) throw new HttpError(409, post.locked);
    const { job, made } = await findMade(client, group, body.version);
    const slides = body.slides ?? made.slides;
    if (
      (made.format === 'reel') !== (slides.length === 0) ||
      (body.reel && made.format !== 'reel')
    ) {
      throw new HttpError(400, 'This does not fit the format of the post');
    }
    // A description belongs to the words of its slide, wherever that slide is now.
    const altBySlide = new Map(
      made.slides.map((slide, index) => [JSON.stringify(slide), made.altTexts[index]])
    );
    const next: MadePost = {
      ...made,
      format: made.format === 'picture' && slides.length > 1 ? 'carousel' : made.format,
      look: body.look ?? made.look,
      slides,
      reel: body.reel ?? made.reel,
      caption: body.caption ?? made.caption,
      hashtags: body.hashtags
        ? [
            ...new Set(
              body.hashtags.map((tag) => `#${tag.replace(/^#+/, '').replace(/\s+/g, '')}`)
            ),
          ].filter((tag) => tag.length > 1)
        : made.hashtags,
      altTexts: slides.map((slide) => altBySlide.get(JSON.stringify(slide)) || slideAlt(slide)),
      // A person went over the words, so the gaps the checks left are theirs now.
      leftOut: body.slides || body.reel ? [] : made.leftOut,
    };
    // Changed after it was put in the post: it has to be put there again.
    if (
      !(await saveJob(job, { output: asJson(next), status: 'READY', note: null, decidedAt: null }))
    ) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
    return detail(client, group);
  },

  async slidePicture(scope: ClientScope, group: string, number: number): Promise<Buffer> {
    const client = await loadTeamClient(scope);
    const { made } = await findMade(client, group);
    const slide = made.slides[number - 1];
    if (!slide) throw new HttpError(404, 'Slide not found');
    const brand = await brandOf(client);
    return inTurn(() =>
      renderSlide({ slide, index: number - 1, total: made.slides.length, look: made.look, brand })
    );
  },

  /**
   * Puts what was made into the draft on the calendar: pictures, caption and hashtags, or the script
   * as notes. The post stays a draft; nobody outside the team sees anything.
   */
  async use(
    scope: ClientScope,
    group: string,
    { version, replaceMedia }: { version: string; replaceMedia: boolean },
    userId: string
  ): Promise<TeamPostDetail> {
    const client = await loadTeamClient(scope);
    // Read before everything else: whatever changes from here on stops the write at the end.
    const seen = await prisma.socialPost.findMany({
      where: { organizationId: client.organizationId, group, deletedAt: null },
      select: { id: true, updatedAt: true },
    });
    const post = await findPost(client, group);
    if (post.locked) throw new HttpError(409, post.locked);
    const { job, made } = await findMade(client, group, version);
    if (job.decidedAt && job.status === 'READY' && Date.now() - job.decidedAt.getTime() < USE_MS) {
      throw new HttpError(409, 'Somebody is putting it in the post right now.');
    }
    const isReel = made.format === 'reel';
    if (!isReel && post.media.length > 0 && !replaceMedia) {
      throw new HttpError(
        409,
        'This post has pictures already. Say first that they may be replaced.'
      );
    }
    // Of two people who press at the same time, only one goes on.
    const claimedAt = new Date();
    if (!(await saveJob(job, { decidedAt: claimedAt, decidedById: userId }))) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
    // The claim ends when it did not work, so that the next press can try again.
    const release = () =>
      prisma.socialAiTeamJob
        .updateMany({
          where: { id: job.id, decidedAt: claimedAt },
          data: { decidedAt: job.decidedAt, updatedAt: job.updatedAt },
        })
        .catch((error) => console.error('[ai-team] a claim was not released', error));
    let mediaIds: string[] | null = null;
    let sameText = true;
    try {
      const saved = await postService.getGroup(client.scope, group);
      // The composer writes one text for all channels; where someone gave each its own, they stay.
      sameText = new Set(saved.posts.map((item) => item.values[0]?.content.trim())).size <= 1;
      const content = captionWithTags(made);
      const slideIds = isReel ? null : await uploadSlides(client, made);
      mediaIds = slideIds;
      const update: Parameters<typeof postService.update>[2] = {
        type: 'draft',
        date: saved.publishDate,
        tagIds: saved.tags.map((tag) => tag.id),
        recurrence: saved.recurrence
          ? {
              rule: saved.recurrence.rule,
              until: saved.recurrence.until,
              maxRuns: saved.recurrence.maxRuns,
              evergreen: saved.recurrence.evergreen,
            }
          : null,
        posts: saved.posts.map((item) => ({
          integrationId: item.channel.id,
          ...(item.firstComment ? { firstComment: item.firstComment } : {}),
          values: item.values.map((value, index) => {
            const isFirst = index === 0;
            const keepsMedia = !isFirst || slideIds === null;
            return {
              content: isFirst && sameText ? content : value.content,
              mediaIds: keepsMedia ? value.media.map((file) => file.id) : slideIds,
              ...(keepsMedia
                ? {
                    mediaFormats: Object.fromEntries(
                      value.media.flatMap((file) => (file.format ? [[file.id, file.format]] : []))
                    ),
                  }
                : {}),
              delay: value.delay,
            };
          }),
        })),
      };
      await postService.update(client.scope, group, update, seen);
    } catch (error) {
      if (mediaIds) await removePictures(client, mediaIds);
      await release();
      throw error;
    }
    if (isReel && made.reel) {
      // Notes for whoever films it; `description` is never published.
      await prisma.socialPost.updateMany({
        where: {
          organizationId: client.organizationId,
          customerId: client.customerId,
          group,
          deletedAt: null,
          parentPostId: null,
          state: 'DRAFT',
        },
        data: { description: reelNotes(made.reel) },
      });
    }
    const now = await findPost(client, group);
    await prisma.socialAiTeamJob.updateMany({
      // Words saved while the pictures were drawn are not in the post yet, so they stay "to check".
      where: {
        id: job.id,
        activeKey: { not: null },
        decidedAt: claimedAt,
      },
      data: {
        status: 'ACCEPTED',
        textKey: textKey(now.content),
        note: sameText
          ? null
          : 'The channels of this post have different texts, so only the pictures went in.',
      },
    });
    await logAudit({
      action: 'ai_team.use',
      targetType: 'post_group',
      targetId: group,
      metadata: { customerId: client.customerId, format: made.format, slides: made.slides.length },
    });
    return detail(client, group);
  },

  /** Writes a message for the client. It is never sent from here. */
  async writeMessage(
    scope: ClientScope,
    body: {
      kind: 'approval' | 'reply';
      language: ClientMessageLanguage;
      month: string;
      wish?: string;
    },
    userId: string
  ): Promise<void> {
    const client = await loadTeamClient(scope);
    const { kind, language, month } = body;
    const request = { kind, language, month, wish: body.wish || null };
    if (kind === 'reply') {
      await planService.assertFeature(client.organizationId, 'ai');
      const id = await replaceJob(
        client,
        { kind: 'MESSAGE', subject: MESSAGE_SUBJECT, request },
        userId
      );
      if (!id) throw new HttpError(409, 'The client helper is still writing.');
      return startJobs([id]);
    }
    const range = monthRange(month, client.timeZone);
    const [posts, organization] = await Promise.all([
      loadTeamPosts(client, { publishDate: { gte: range.start, lt: range.end } }),
      prisma.organization.findUnique({
        where: { id: client.organizationId },
        select: { name: true },
      }),
    ]);
    const going = (await loadItems(client, posts, false)).filter(
      (post) => post.step === 'READY' || post.step === 'AT_CLIENT'
    );
    if (going.length === 0) {
      throw new HttpError(409, `No post of ${monthLabel(month)} is ready for the client yet.`);
    }
    const day = (iso: string) =>
      new Date(iso).toLocaleDateString(language === 'hindi' ? 'hi-IN' : 'en-IN', {
        day: 'numeric',
        month: 'short',
        timeZone: client.timeZone,
      });
    const text = approvalMessage(language, {
      month: monthLabel(month, language),
      posts: going.map((post) => ({ title: post.title, date: day(post.publishDate) })),
      link: `${getServerEnv().APP_URL.replace(/\/$/, '')}/portal/content`,
      from: organization?.name ?? '',
    });
    const id = await replaceJob(
      client,
      {
        kind: 'MESSAGE',
        subject: MESSAGE_SUBJECT,
        request,
        done: { output: asJson({ kind, language, text } satisfies TeamMessage), source: 'rules' },
      },
      userId
    );
    if (!id) throw new HttpError(409, 'The client helper is still writing.');
  },

  /**
   * The message goes out now, or is not needed. Called before the sending with the version on
   * screen, so that two people cannot send the same one; `done` false takes that back.
   */
  async closeMessage(
    scope: ClientScope,
    { version, done }: { version: string; done: boolean },
    userId: string
  ): Promise<{ version: string }> {
    const client = await loadTeamClient(scope);
    const job = (await loadActiveJobs(client, 'MESSAGE', [MESSAGE_SUBJECT])).get(MESSAGE_SUBJECT);
    if (
      !job?.output ||
      !['READY', 'ACCEPTED'].includes(job.status) ||
      job.updatedAt.getTime() !== new Date(version).getTime()
    ) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
    // Later than the version on screen in any case, or a second person would still have the newest.
    const updatedAt = new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1));
    const data = done
      ? { status: 'ACCEPTED' as const, decidedAt: updatedAt, decidedById: userId, updatedAt }
      : { status: 'READY' as const, decidedAt: null, decidedById: null, updatedAt };
    if (!(await saveJob(job, data))) throw new HttpError(409, CHANGED_MEANWHILE);
    return { version: updatedAt.toISOString() };
  },
};
