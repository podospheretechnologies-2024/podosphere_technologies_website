import 'server-only';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { notificationService } from '../notifications/notification.service';
import { readMondays, stopRun, toPlanTheme } from './campaign-theme.service';
import { parseDay, remainingWeeks, type CampaignWeek } from './campaign-theme.weeks';
import { enqueueCampaignWeek, type CampaignWeekJobData } from './weekly-plan.queue';
import { planWeek } from './weekly-plan.schedule';
import { weeklyPlanService, type CampaignRun } from './weekly-plan.service';

const NOTE_LENGTH = 300;

/** Still the run this job belongs to: not ended, stopped or started again. */
function runWhere({ organizationId, customerId, themeId, runId }: CampaignWeekJobData) {
  return {
    id: themeId,
    organizationId,
    customerId,
    status: 'ACTIVE' as const,
    draftStatus: 'RUNNING' as const,
    draftRunId: runId,
  };
}

/** A week whose last day passed while the job waited has no open days; the plan skips it. */
function closedWeek(monday: string, timeZone: string): CampaignWeek {
  return { monday, week: planWeek(parseDay(monday), timeZone), days: { from: 0, to: 6 } };
}

/** Worker side of "Draft the month": one job per week, one after another. */
export const campaignDraftService = {
  async draftWeek(job: CampaignWeekJobData, isLastTry: boolean) {
    const where = runWhere(job);
    const row = await prisma.socialCampaignTheme.findFirst({
      where,
      include: {
        organization: { select: { timeZone: true } },
        customer: { select: { name: true } },
      },
    });
    if (!row) return { drafted: false as const, reason: 'The run was ended or replaced.' };
    const mondays = readMondays(row.draftWeeks);
    if (job.index < row.draftWeeksDone) {
      // This week was finished, but the job died before or while it queued the next one.
      await enqueueCampaignWeek({ ...job, index: row.draftWeeksDone });
      return { drafted: false as const, reason: 'This week was done already.' };
    }

    const position = `week ${job.index + 1} of ${mondays.length}`;
    try {
      const monday = mondays[job.index];
      const timeZone = resolveTimeZone(row.organization.timeZone);
      const run: CampaignRun = {
        theme: toPlanTheme(row, monday),
        week:
          remainingWeeks(row.month, new Date(), timeZone).find((week) => week.monday === monday) ??
          closedWeek(monday, timeZone),
        timeZone,
        isCurrent: async () => (await prisma.socialCampaignTheme.count({ where })) > 0,
      };
      const result = await weeklyPlanService.generateForClient(
        { organizationId: job.organizationId, customerId: job.customerId },
        run
      );
      if ('stop' in result) {
        await stopRun(job.themeId, job.runId, `Stopped at ${position}. ${result.reason}`);
        return { drafted: false as const, reason: result.reason };
      }

      const isLast = job.index + 1 >= mondays.length;
      const note = [row.draftNote, result.skipped ? result.reason : null].filter(Boolean).join(' ');
      const { count } = await prisma.socialCampaignTheme.updateMany({
        where: { ...where, draftWeeksDone: job.index },
        data: {
          draftWeeksDone: job.index + 1,
          draftNote: note ? note.slice(0, NOTE_LENGTH) : null,
          ...(isLast ? { draftStatus: 'DONE' as const } : {}),
        },
      });
      if (count > 0 && isLast) {
        await notificationService
          .campaignDrafted(
            job.organizationId,
            { id: job.customerId, name: row.customer.name },
            row.title ?? ''
          )
          .catch((error) => console.error('[campaign-theme] notify failed', error));
      } else if (count > 0) {
        await enqueueCampaignWeek({ ...job, index: job.index + 1 });
      }
      return { drafted: true as const, created: result.created };
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) {
        await stopRun(job.themeId, job.runId, `Stopped at ${position}. ${error.message}`);
        return { drafted: false as const, reason: error.message };
      }
      if (isLastTry) {
        await stopRun(
          job.themeId,
          job.runId,
          `Stopped at ${position}: the AI did not give a usable answer or was not available. Press "Draft the month" to go on.`
        );
      }
      throw error;
    }
  },
};
