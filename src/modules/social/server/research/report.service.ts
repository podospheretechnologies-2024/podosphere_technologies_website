import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { ReportOverview, ResearchReport } from '../../types/research';
import { loadLastReport } from '../ai-team/research.store';
import {
  asJson,
  loadActiveJobs,
  replaceJob,
  REPORT_SUBJECT,
  startJobs,
  toJobInfo,
  type TeamRequests,
} from '../ai-team/team-jobs';
import { loadTeamClient } from '../ai-team/team.service';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitService } from '../ai/brand-kit.service';
import { planService } from '../billing/plan.service';
import { countOwnPosts, countReels, loadOwnWebsite, OWN_POSTS_LABEL } from './report.load';
import { topicsFrom } from './report.prompt';
import type { ReportStartBody } from './report.schema';

type Tenant = { organizationId: string; customerId: string };

async function countSources({ organizationId, customerId }: Tenant) {
  const own = { organizationId, customerId };
  const [data, posts, reels, accounts, sites, website] = await Promise.all([
    prisma.socialResearchSource.count({ where: own }),
    countOwnPosts(own),
    countReels(own),
    prisma.socialCompetitor.count({ where: { ...own, platform: 'instagram' } }),
    prisma.socialCompetitorSite.count({ where: own }),
    loadOwnWebsite(own),
  ]);
  return { data, posts, reels, accounts, sites, website: website ? 1 : 0 };
}

export const reportService = {
  async overview(scope: ClientScope): Promise<ReportOverview> {
    const client = await loadTeamClient(scope);
    const [jobs, last, aiReady, kit, counts] = await Promise.all([
      loadActiveJobs(client, 'REPORT', [REPORT_SUBJECT]),
      loadLastReport(client),
      aiSettingsService.isTextConfigured(client.scope).catch(() => false),
      brandKitService.get(client.scope),
      countSources(client),
    ]);
    const job = jobs.get(REPORT_SUBJECT);
    const asked = (job?.request as unknown as TeamRequests['REPORT'] | undefined)?.topics;
    return {
      client: client.name,
      willRead: [
        { label: 'Texts in client data', count: counts.data },
        { label: OWN_POSTS_LABEL, count: counts.posts },
        { label: 'Our own website', count: counts.website },
        { label: 'Reels taken apart', count: counts.reels },
        { label: 'Competitors on Instagram', count: counts.accounts },
        { label: 'Websites of competitors', count: counts.sites },
        { label: 'Trends of the Trends page', count: null },
      ],
      job: job ? toJobInfo(job, { outdated: false, aiReady }) : null,
      // Until a new one is done, the last one stays on screen.
      result: (last?.output ?? null) as unknown as ResearchReport | null,
      readAt: last?.createdAt.toISOString() ?? null,
      topics: asked ?? topicsFrom(kit.what_we_sell ?? ''),
    };
  },

  /** Costs AI credit, so only a press of the button comes here. */
  async start(scope: ClientScope, { topics, wish }: ReportStartBody, userId: string) {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const counts = await countSources(client);
    if (topics.length === 0 && Object.values(counts).every((count) => count === 0)) {
      throw new HttpError(
        400,
        'There is nothing to read yet. Add client data or a competitor, or write a topic to look up.'
      );
    }
    const id = await replaceJob(
      client,
      { kind: 'REPORT', subject: REPORT_SUBJECT, request: { topics, wish: wish || null } },
      userId
    );
    if (!id) throw new HttpError(409, 'The report is still being made.');
    await startJobs([id], { isLong: true });
  },

  /** Which ideas go to the planner and the maker. */
  async keepIdeas(scope: ClientScope, kept: readonly string[]): Promise<void> {
    const client = await loadTeamClient(scope);
    const job = await loadLastReport(client);
    const report = job?.output as unknown as ResearchReport | null | undefined;
    if (!job || !report) throw new HttpError(404, 'There is no report yet');
    const known = new Set(report.ideas.map((idea) => idea.id));
    if (kept.some((id) => !known.has(id))) {
      throw new HttpError(409, 'There is a new report. Load the page again.');
    }
    const ideas = report.ideas.map((idea) => ({ ...idea, kept: kept.includes(idea.id) }));
    const { count } = await prisma.socialAiTeamJob.updateMany({
      where: {
        id: job.id,
        organizationId: client.organizationId,
        customerId: client.customerId,
        updatedAt: job.updatedAt,
      },
      data: { output: asJson({ ...report, ideas }) },
    });
    if (count === 0) {
      throw new HttpError(409, 'Someone changed this in the meantime. Look at it again.');
    }
  },
};
