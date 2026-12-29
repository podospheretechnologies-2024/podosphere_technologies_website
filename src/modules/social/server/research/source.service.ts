import 'server-only';
import { z } from 'zod';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import { COMPARE_DAYS, SOURCE_LIMITS } from '../../config/research';
import { TREND_HIDDEN_DAYS } from '../../config/trends';
import type {
  KnownFact,
  ResearchDataOverview,
  ResearchSourceDetail,
  ResearchSourceItem,
} from '../../types/research';
import type { TeamTenant } from '../ai-team/team-jobs';
import { brandKitService } from '../ai/brand-kit.service';
import { shorten } from '../ai/weekly-plan.learning';
import type { ChatUpload } from '../client-chat/chat-file.service';
import { formatMegabytes, readStreamToBuffer } from '../media/read-upload';
import { assertReadableFile, cleanText, cutText, keepWithinLimit, readFileText } from './file-text';
import { readLink } from './source-link';

const DAY_MS = 24 * 60 * 60 * 1000;
const START_LENGTH = 240;
/** Title of a note that has none: its first words. */
const NOTE_TITLE_LENGTH = 60;
/** Of one workspace. Opening pages and files is work for the server. */
const READS_PER_HOUR = 60;
export const SOURCE_BUDGET = 40_000;

const LINK_ERROR = 'Enter the link, for example example.com/about';
const title = z
  .string()
  .trim()
  .max(SOURCE_LIMITS.title, `The title can have at most ${SOURCE_LIMITS.title} characters`);
const text = z
  .string()
  .transform(cleanText)
  .refine((value) => value.length > 0, 'Write the note first')
  .refine(
    (value) => value.length <= SOURCE_LIMITS.text,
    `A note can have at most ${SOURCE_LIMITS.text.toLocaleString('en-IN')} characters`
  );

export const addSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), title: title.optional(), text }),
  z.object({
    kind: z.literal('link'),
    /** People type "example.com"; https is assumed. */
    url: z
      .string()
      .trim()
      .min(1, LINK_ERROR)
      .max(2000, 'The link is too long')
      .transform((value) => (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`))
      .pipe(z.url({ protocol: /^https?$/, hostname: /\./, error: LINK_ERROR })),
  }),
]);
export type AddSourceBody = z.infer<typeof addSourceSchema>;

export const editSourceSchema = z
  .object({
    title: title.optional(),
    text: text.optional(),
    /** What the person started from, to see that nobody changed it since. */
    was: z.object({ title: z.string(), text: z.string() }).optional(),
  })
  .refine((body) => body.title !== undefined || body.text !== undefined, 'Nothing was changed');
export type EditSourceBody = z.infer<typeof editSourceSchema>;

const CHANGED_MEANWHILE = 'Someone changed this in the meantime. Look at it again.';

const ownedBy = ({ organizationId, customerId }: TeamTenant) => ({ organizationId, customerId });

/** The first line with words in it, without the marks of a heading or a list. */
function titleFrom(value: string): string {
  const line = value.split('\n').find((part) => /[\p{L}\p{N}]/u.test(part)) ?? '';
  return shorten(line.replace(/^[\s#>*•-]+/, ''), NOTE_TITLE_LENGTH) || 'Note';
}

async function assertRoom(tenant: TeamTenant) {
  if ((await prisma.socialResearchSource.count({ where: ownedBy(tenant) })) < SOURCE_LIMITS.count) {
    return;
  }
  throw new HttpError(
    409,
    `At most ${SOURCE_LIMITS.count} notes, links and files for one client. Remove one first.`
  );
}

async function findSource(tenant: TeamTenant, id: string) {
  const row = await prisma.socialResearchSource.findFirst({ where: { ...ownedBy(tenant), id } });
  if (!row) throw new HttpError(404, 'This is not there any more. Load the page again.');
  return row;
}

function countRead({ organizationId }: TeamTenant) {
  return assertRateLimitOf(
    `research:read:${organizationId}`,
    READS_PER_HOUR,
    60 * 60,
    'Many links and files were read in the last hour. Try again later.'
  );
}

/** Without the text, which can be long; the database gives only its start and its length. */
async function listSources(tenant: TeamTenant): Promise<ResearchSourceItem[]> {
  const { organizationId, customerId } = tenant;
  const [rows, starts] = await Promise.all([
    prisma.socialResearchSource.findMany({
      where: ownedBy(tenant),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, kind: true, title: true, url: true, note: true, createdAt: true },
    }),
    prisma.$queryRaw<{ id: string; opening: string; size: bigint | number }[]>`
      SELECT id, LEFT(\`text\`, ${START_LENGTH * 2}) AS opening, CHAR_LENGTH(\`text\`) AS size
      FROM social_research_sources
      WHERE organizationId = ${organizationId} AND customerId = ${customerId}`,
  ]);
  const byId = new Map(starts.map((row) => [row.id, row]));
  return rows.map(({ createdAt, ...row }) => {
    const found = byId.get(row.id);
    return {
      ...row,
      start: shorten(found?.opening ?? '', START_LENGTH),
      characters: Number(found?.size ?? 0),
      createdAt: createdAt.toISOString(),
    };
  });
}

const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en-IN')} ${value === 1 ? one : many}`;

/** What the app knows by itself, so that nobody types it again. */
async function knownFacts(tenant: TeamTenant, now: Date): Promise<KnownFact[]> {
  const { organizationId, customerId } = tenant;
  const owner = ownedBy(tenant);
  const [kit, channels, studies, accounts, sites, trends] = await Promise.all([
    brandKitService.get({ organizationId, customerIds: [customerId] }),
    prisma.socialIntegration.findMany({
      where: { ...owner, deletedAt: null },
      select: { id: true },
    }),
    prisma.socialAiTeamJob.findMany({
      where: { ...owner, kind: 'REEL', status: { in: ['READY', 'ACCEPTED'] } },
      select: { subject: true },
      distinct: ['subject'],
    }),
    prisma.socialCompetitor.count({ where: { ...owner, platform: 'instagram' } }),
    prisma.socialCompetitorSite.count({ where: owner }),
    prisma.socialTrendItem.count({
      where: {
        ...owner,
        itemDate: { gte: new Date(now.getTime() - TREND_HIDDEN_DAYS * DAY_MS) },
        marks: { none: { customerId, dismissedAt: { not: null } } },
      },
    }),
  ]);
  const posts = channels.length
    ? await prisma.socialExternalPost.count({
        where: {
          integrationId: { in: channels.map(({ id }) => id) },
          type: { in: PUBLISHED_POST_TYPE_VALUES },
          publishedAt: { gte: new Date(now.getTime() - COMPARE_DAYS * DAY_MS) },
        },
      })
    : 0;

  /** What makes a brand kit useful for research; colours alone do not. */
  const wanted = [kit.what_we_sell, kit.audience, kit.tone_of_voice];
  const filled = wanted.filter((value) => value?.trim()).length;
  const competitors = [
    accounts ? count(accounts, 'Instagram account') : null,
    sites ? count(sites, 'website') : null,
  ].filter(Boolean);
  return [
    {
      key: 'brand',
      label: 'Brand kit',
      line:
        filled === wanted.length
          ? 'What they sell, for whom and how they sound'
          : filled
            ? 'Partly filled in. Add what they sell, the audience and the tone.'
            : 'Empty. Fill it in once, all AI work uses it.',
      isThere: filled > 0,
      href: `${SOCIAL_BASE_PATH}/ai`,
    },
    {
      key: 'posts',
      label: 'Own posts',
      line: posts
        ? `${count(posts, 'post')} of the last ${COMPARE_DAYS} days, with numbers`
        : channels.length
          ? `No posts of the last ${COMPARE_DAYS} days were read yet`
          : 'No account is connected',
      isThere: posts > 0,
      href: `${SOCIAL_BASE_PATH}/${channels.length ? 'analytics' : 'channels'}`,
    },
    {
      key: 'reels',
      label: 'Reels',
      line: studies.length ? `${count(studies.length, 'reel')} studied` : 'No reel studied yet',
      isThere: studies.length > 0,
      href: `${SOCIAL_BASE_PATH}/research?tab=reels`,
    },
    {
      key: 'competitors',
      label: 'Competitors',
      line: competitors.join(' and ') || 'No competitor added yet',
      isThere: competitors.length > 0,
      href: `${SOCIAL_BASE_PATH}/research?tab=competitors`,
    },
    {
      key: 'trends',
      label: 'Trends',
      line: trends
        ? `${count(trends, 'trend')} of the last ${TREND_HIDDEN_DAYS} days`
        : `Nothing of the last ${TREND_HIDDEN_DAYS} days yet`,
      isThere: trends > 0,
      href: `${SOCIAL_BASE_PATH}/trends`,
    },
  ];
}

async function readUpload({ body, declaredSize }: ChatUpload): Promise<Buffer> {
  if (!body) throw new HttpError(400, 'No file was uploaded');
  if (declaredSize && declaredSize > SOURCE_LIMITS.fileBytes) {
    await body.cancel();
    throw new HttpError(
      413,
      `File is too large. The limit is ${formatMegabytes(SOURCE_LIMITS.fileBytes)}.`
    );
  }
  return readStreamToBuffer([], body.getReader(), SOURCE_LIMITS.fileBytes);
}

const fileTitle = (fileName: string) =>
  shorten(fileName.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/_+/g, ' '), SOURCE_LIMITS.title) ||
  'File';

/** For the agency only. The caller checked the rights on this client and that the AI team is on. */
export const sourceService = {
  async overview(tenant: TeamTenant, now = new Date()): Promise<ResearchDataOverview> {
    const [sources, known] = await Promise.all([listSources(tenant), knownFacts(tenant, now)]);
    return { sources, known };
  },

  async detail(tenant: TeamTenant, id: string): Promise<ResearchSourceDetail> {
    const { id: sourceId, kind, title: name, url, text: words } = await findSource(tenant, id);
    return { id: sourceId, kind, title: name, url, text: words };
  },

  async add(tenant: TeamTenant, body: AddSourceBody, userId: string): Promise<void> {
    await assertRoom(tenant);
    const owner = { ...ownedBy(tenant), createdById: userId };
    if (body.kind === 'note') {
      await prisma.socialResearchSource.create({
        data: {
          ...owner,
          kind: 'NOTE',
          title: body.title || titleFrom(body.text),
          text: body.text,
        },
      });
      return;
    }
    const known = await prisma.socialResearchSource.findMany({
      where: { ...ownedBy(tenant), kind: 'LINK' },
      select: { url: true },
    });
    if (known.some(({ url }) => url === body.url)) {
      throw new HttpError(409, 'This link is already in the list. Press "Read again" there.');
    }
    await countRead(tenant);
    const page = await readLink(body.url);
    await prisma.socialResearchSource.create({
      data: {
        ...owner,
        kind: 'LINK',
        title: shorten(page.title ?? new URL(body.url).hostname, SOURCE_LIMITS.title),
        url: body.url,
        text: page.text,
        note: page.note,
      },
    });
  },

  /** Keeps the text of the file, never the file. */
  async addFile(tenant: TeamTenant, file: ChatUpload, userId: string): Promise<void> {
    assertReadableFile(file.fileName);
    await assertRoom(tenant);
    await countRead(tenant);
    const read = await readFileText(file.fileName, await readUpload(file));
    await prisma.socialResearchSource.create({
      data: {
        ...ownedBy(tenant),
        createdById: userId,
        kind: 'FILE',
        title: fileTitle(file.fileName),
        text: read.text,
        note: read.note,
      },
    });
  },

  /** Loads the page of a link again. When that does not work, what was read before stays. */
  async readAgain(tenant: TeamTenant, id: string): Promise<void> {
    const { url } = await this.detail(tenant, id);
    if (!url) throw new HttpError(400, 'Only a link can be read again');
    await countRead(tenant);
    const page = await readLink(url);
    await prisma.socialResearchSource.updateMany({
      where: { ...ownedBy(tenant), id },
      // The title stays, somebody may have changed it. The date is that of the text.
      data: { text: page.text, note: page.note, createdAt: new Date() },
    });
  },

  async edit(tenant: TeamTenant, id: string, body: EditSourceBody): Promise<void> {
    const source = await findSource(tenant, id);
    if (body.text !== undefined && source.kind !== 'NOTE') {
      throw new HttpError(400, 'Only the text of a note can be changed');
    }
    const { was } = body;
    if (was && (was.title !== source.title || was.text !== source.text)) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
    const kept = body.text === undefined ? null : keepWithinLimit(body.text);
    const name =
      body.title === undefined
        ? undefined
        : body.title ||
          (source.kind === 'NOTE' ? titleFrom(kept?.text ?? source.text) : source.title);
    const { count: changed } = await prisma.socialResearchSource.updateMany({
      where: { ...ownedBy(tenant), id, updatedAt: source.updatedAt },
      data: { ...(name ? { title: name } : {}), ...(kept ? { text: kept.text } : {}) },
    });
    if (changed === 0) throw new HttpError(409, CHANGED_MEANWHILE);
  },

  async remove(tenant: TeamTenant, id: string): Promise<void> {
    await prisma.socialResearchSource.deleteMany({ where: { ...ownedBy(tenant), id } });
  },
};

// ------------------------------------------------------------------------------ for the AI work

export interface SourceText {
  id: string;
  title: string;
  kind: ResearchSourceItem['kind'];
  url: string | null;
  text: string;
  /** Only the first part fitted. */
  isCut: boolean;
}

/** Short texts stay whole, and what they leave is shared by the long ones. */
export function fairShares(lengths: readonly number[], budget: number): number[] {
  const shares = lengths.map(() => 0);
  let left = Math.max(0, budget);
  const order = lengths.map((_, index) => index).sort((a, b) => lengths[a] - lengths[b]);
  order.forEach((index, position) => {
    const share = Math.floor(left / (order.length - position));
    shares[index] = Math.min(lengths[index], share);
    left -= shares[index];
  });
  return shares;
}

/** What the team gave about the client, newest first, together at most `budget` characters. */
export async function loadSourceTexts(
  tenant: TeamTenant,
  budget = SOURCE_BUDGET
): Promise<SourceText[]> {
  const rows = await prisma.socialResearchSource.findMany({
    where: ownedBy(tenant),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: SOURCE_LIMITS.count,
    select: { id: true, title: true, kind: true, url: true, text: true },
  });
  const shares = fairShares(
    rows.map(({ text }) => text.length),
    budget
  );
  return rows
    .map((row, index) => ({
      ...row,
      text: cutText(row.text, shares[index]),
      isCut: shares[index] < row.text.length,
    }))
    .filter(({ text }) => text.length > 0);
}
