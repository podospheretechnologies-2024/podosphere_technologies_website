import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { addLocalDays, fromLocal, localDayKey, toLocal } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import { getUpcomingOccasions } from '../../config/festival-calendar';
import type { CalendarPlan, ResearchReport } from '../../types/research';
import { loadIdeaLines, loadLastReport } from '../ai-team/research.store';
import type { TeamRequests, TeamTenant } from '../ai-team/team-jobs';
import type { Prepared } from '../ai-team/team-run.service';
import { brandKitService } from '../ai/brand-kit.service';
import { brandKitText, loadActiveTheme } from '../ai/campaign-theme.service';
import { parseDay } from '../ai/campaign-theme.weeks';
import { planWeek } from '../ai/weekly-plan.schedule';
import { writingRulesService } from '../ai/writing-rules.service';
import { loadPlannedTopics } from '../trends/trend.service';
import { addDays, planWindows, weekdayOf, type PlanWindow } from './calendar.days';
import {
  CalendarFormat,
  calendarMaterial,
  calendarTask,
  cleanCalendar,
  type CalendarMaterial,
} from './calendar.prompt';
import { loadOtherNames, loadOwnPosts, loadReelNotes } from './report.load';
import { orElse } from './report.run';

export { CALENDAR_SHAPE } from './calendar.prompt';

type CalendarRequest = TeamRequests['CALENDAR'];
type CalendarExtra = Omit<CalendarMaterial, 'input'>;

/** Days from `from` to `to`, both included, that have a post of this client on any channel. */
export async function loadTakenDays(
  { organizationId, customerId }: TeamTenant,
  { from, to, timeZone }: { from: string; to: string; timeZone: string },
  /** Posts that do not count. */
  except: readonly string[] = []
): Promise<Set<string>> {
  const rows = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: {
        gte: fromLocal(parseDay(from), 0, timeZone),
        lt: fromLocal(addLocalDays(parseDay(to), 1), 0, timeZone),
      },
      ...(except.length > 0 ? { group: { notIn: [...except] } } : {}),
    },
    select: { publishDate: true },
  });
  return new Set(rows.map((row) => localDayKey(toLocal(row.publishDate, timeZone))));
}

export const tomorrowIn = (timeZone: string, now = new Date()) =>
  addDays(localDayKey(toLocal(now, timeZone)), 1);

export async function loadWindows(
  tenant: TeamTenant,
  { from, weeks, perWeek }: Pick<CalendarRequest, 'from' | 'weeks' | 'perWeek'>,
  timeZone: string
): Promise<PlanWindow[]> {
  const taken = await loadTakenDays(tenant, { from, to: addDays(from, weeks * 7 - 1), timeZone });
  return planWindows({ from, weeks, perWeek, taken, earliest: tomorrowIn(timeZone) });
}

export const NO_FREE_DAY =
  'Every day of these weeks is over or has a post already. Pick a later start day or more weeks.';

const mondayOf = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));

/** The campaign theme of each week in use, with its angle. */
export async function loadThemes(
  { organizationId, customerId }: TeamTenant,
  { from, to, timeZone }: { from: string; to: string; timeZone: string }
) {
  const mondays: string[] = [];
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) mondays.push(monday);
  const themes = await Promise.all(
    mondays.map(async (monday) => {
      const week = planWeek(parseDay(monday), timeZone);
      const active = await loadActiveTheme(organizationId, customerId, week);
      if (!active) return [];
      const sunday = addDays(monday, 6);
      return [
        {
          theme: active.theme,
          from: monday < from ? from : monday,
          to: sunday > to ? to : sunday,
        },
      ];
    })
  );
  return themes.flat();
}

async function loadClient({ organizationId, customerId }: TeamTenant) {
  const [customer, organization] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId },
      select: { name: true },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
  ]);
  return { name: customer?.name ?? '', timeZone: resolveTimeZone(organization?.timeZone) };
}

export async function prepareCalendar(job: SocialAiTeamJob): Promise<Prepared> {
  const { from, weeks, perWeek, wish } = job.request as unknown as CalendarRequest;
  const { organizationId, customerId } = job;
  const tenant = { organizationId, customerId };
  const scope = { organizationId, customerIds: [customerId] };
  const client = await loadClient(tenant);
  const { timeZone } = client;
  const to = addDays(from, weeks * 7 - 1);
  const windows = await loadWindows(tenant, { from, weeks, perWeek }, timeZone);
  if (windows.every((window) => window.posts === 0)) throw new HttpError(409, NO_FREE_DAY);

  const [report, ideas, own, reels, rules, themes, usedTopics, otherNames, kit] = await Promise.all(
    [
      loadLastReport(tenant),
      loadIdeaLines(tenant),
      orElse('own posts', loadOwnPosts(tenant, timeZone), []),
      orElse('reels', loadReelNotes(tenant), []),
      writingRulesService.promptLines(scope),
      loadThemes(tenant, { from, to, timeZone }),
      loadPlannedTopics({ ...tenant, ...client }, new Date()),
      loadOtherNames(tenant),
      brandKitService.get(scope),
    ]
  );
  const hasBrandKit = Object.values(kit).some((value) => value?.trim());
  const { input, ...extra } = calendarMaterial({
    clientName: client.name,
    windows,
    report: (report?.output ?? null) as unknown as ResearchReport | null,
    ideas,
    own,
    reels,
    occasions: getUpcomingOccasions(new Date(`${from}T00:00:00Z`), weeks * 7 + 1),
    themes,
    usedTopics,
    otherNames,
    hasBrandKit,
    wish,
  });
  // An occasion alone says nothing about this client.
  if (extra.sources.every((source) => source.side === 'both')) {
    throw new HttpError(
      400,
      'There is nothing to plan from yet. Make a report or fill in the brand kit first.'
    );
  }
  return {
    task: calendarTask({
      posts: windows.reduce((sum, window) => sum + window.posts, 0),
      hasThemes: themes.length > 0,
      rules,
    }),
    input,
    format: CalendarFormat,
    // An empty kit falls back to the agency's own, whose facts must not end up in the client's posts.
    brandKit: hasBrandKit ? 'include' : 'omit',
    extra: extra satisfies CalendarExtra,
  };
}

export async function calendarResult(
  job: SocialAiTeamJob,
  answer: unknown,
  extra: object | undefined
): Promise<CalendarPlan> {
  const material = extra as CalendarExtra | undefined;
  if (!material) throw new HttpError(422, 'What the plan was made from is gone. Start it again.');
  const request = job.request as unknown as CalendarRequest;
  const { organizationId, customerId } = job;
  const tenant = { organizationId, customerId };
  const scope = { organizationId, customerIds: [customerId] };
  const client = await loadClient(tenant);
  // Looked at again: an answers file can come days later, and people plan posts meanwhile.
  const [windows, usedTopics, kitText, kit] = await Promise.all([
    loadWindows(tenant, request, client.timeZone),
    loadPlannedTopics({ ...tenant, ...client }, new Date()),
    brandKitText(scope),
    brandKitService.get(scope),
  ]);
  if (windows.every((window) => window.posts === 0)) throw new HttpError(422, NO_FREE_DAY);
  const plan = cleanCalendar(CalendarFormat.parse(answer), {
    material,
    windows,
    usedTopics,
    checks: {
      known: [kitText, material.factsText, request.wish].filter(Boolean).join('\n'),
      avoid: kit.words_to_avoid ?? '',
    },
  });
  if (plan.posts.length === 0) {
    throw new HttpError(422, 'Nothing in the answer passed the checks. Try again.');
  }
  return plan;
}
