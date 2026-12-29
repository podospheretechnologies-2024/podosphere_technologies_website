import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { localDayKey, toLocal } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import { COMPETITOR_SITES_MAX } from '../../config/ai-team';
import { COMPARE_DAYS } from '../../config/research';
import type { ResearchReport } from '../../types/research';
import { readSite } from '../ai-team/research.site';
import type { TeamRequests } from '../ai-team/team-jobs';
import type { Prepared } from '../ai-team/team-run.service';
import { brandKitService } from '../ai/brand-kit.service';
import { brandKitText } from '../ai/campaign-theme.service';
import { loadPlannedTopics, trendService } from '../trends/trend.service';
import { loadCompare } from './compare.service';
import { searchNews } from './news';
import { countOwnPosts, loadOwnPosts, loadOwnWebsite, loadReelNotes } from './report.load';
import { INPUT_BUDGET, reportMaterial, type ReportMaterial } from './report.material';
import { cleanReport, REPORT_TASK, ReportFormat } from './report.prompt';
import { loadSourceTexts } from './source.service';

export { REPORT_SHAPE } from './report.prompt';

const SITE_NAME = 'Our website';

type ReportExtra = Omit<ReportMaterial, 'input'> & { topics: string[] };

/** One source that cannot be read must not cost the whole report. */
export async function orElse<T>(what: string, loading: Promise<T>, fallback: T): Promise<T> {
  try {
    return await loading;
  } catch (error) {
    console.error(`[research] ${what} could not be read`, error);
    return fallback;
  }
}

export async function prepareReport(job: SocialAiTeamJob): Promise<Prepared> {
  const { topics, wish } = job.request as unknown as TeamRequests['REPORT'];
  const { organizationId, customerId } = job;
  const tenant = { organizationId, customerId };
  const scope = { organizationId, customerIds: [customerId] };
  const now = new Date();
  const [customer, organization, kit, siteRows, website] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId },
      select: { name: true },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
    brandKitService.get(scope),
    prisma.socialCompetitorSite.findMany({
      where: tenant,
      orderBy: { createdAt: 'asc' },
      take: COMPETITOR_SITES_MAX,
      select: { name: true, url: true },
    }),
    loadOwnWebsite(tenant),
  ]);
  const timeZone = resolveTimeZone(organization?.timeZone);
  const [texts, compare, own, ownCount, reels, trends, plannedTopics, news, ownSite, sites] =
    await Promise.all([
      orElse('client data', loadSourceTexts(tenant, INPUT_BUDGET / 2), []),
      orElse('competitors', loadCompare(tenant), null),
      orElse('own posts', loadOwnPosts(tenant, timeZone), []),
      orElse('own posts', countOwnPosts(tenant), 0),
      orElse('reels', loadReelNotes(tenant), []),
      orElse('trends', trendService.list(scope), null),
      loadPlannedTopics({ ...tenant, name: customer?.name ?? '', timeZone }, now),
      searchNews(topics),
      website ? readSite(SITE_NAME, website) : null,
      Promise.all(siteRows.map((site) => readSite(site.name, site.url))),
    ]);
  const { input, ...material } = reportMaterial({
    clientName: customer?.name ?? '',
    today: localDayKey(toLocal(now, timeZone)),
    days: compare?.days ?? COMPARE_DAYS,
    texts,
    own,
    ownCount,
    reels,
    accounts: compare?.accounts ?? [],
    ownSite,
    sites,
    // What competitors posted and our own best posts are in the input already.
    trends: (trends?.items ?? [])
      .filter(
        (item) => !item.isSensitive && item.origin !== 'COMPETITOR' && item.origin !== 'OWN_POST'
      )
      .map((item) => ({ title: item.title, url: item.link, source: item.sourceName })),
    news,
    plannedTopics,
    wish,
  });
  if (material.sources.length === 0) {
    const why = material.read.flatMap(({ label, note }) => (note ? [`${label}. ${note}`] : []));
    throw new HttpError(
      400,
      `There was nothing to read. ${why.slice(0, 2).join(' ')} Add client data or a competitor first.`
    );
  }
  return {
    task: REPORT_TASK,
    input,
    format: ReportFormat,
    // An empty kit falls back to the agency's own, whose facts must not end up in the client's ideas.
    brandKit: Object.values(kit).some((value) => value?.trim()) ? 'include' : 'omit',
    extra: { ...material, topics: plannedTopics } satisfies ReportExtra,
  };
}

export async function reportResult(
  job: SocialAiTeamJob,
  answer: unknown,
  extra: object | undefined
): Promise<ResearchReport> {
  const material = extra as ReportExtra | undefined;
  if (!material) throw new HttpError(422, 'What was read is gone. Start the report again.');
  const { wish } = job.request as unknown as TeamRequests['REPORT'];
  const scope = { organizationId: job.organizationId, customerIds: [job.customerId] };
  const [kitText, kit] = await Promise.all([brandKitText(scope), brandKitService.get(scope)]);
  const report = cleanReport(
    ReportFormat.parse(answer),
    material,
    {
      known: [kitText, wish, material.ourText].filter(Boolean).join('\n'),
      avoid: kit.words_to_avoid ?? '',
    },
    material.topics
  );
  if (report.findings.length === 0 && report.ideas.length === 0) {
    throw new HttpError(422, 'Nothing in the answer passed the checks. Try again.');
  }
  return report;
}
