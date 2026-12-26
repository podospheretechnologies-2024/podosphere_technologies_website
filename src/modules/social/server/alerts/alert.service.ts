import 'server-only';
import { todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { fromMetaMinorUnits } from '../../config/ads';
import { socialSections } from '../../config/navigation';
import { notificationService } from '../notifications/notification.service';

const SLA_SWEEP_BATCH = 100;

export const alertService = {
  /** @deprecated Prefer notificationService.create with a typed SocialNotificationType. */
  async createNotification(organizationId: string, content: string, link?: string) {
    await notificationService.create({
      organizationId,
      type: 'alert',
      content,
      link,
    });
  },

  /**
   * One bell per campaign and day when today's spend reaches 80% of the campaign's daily budget.
   * Only owners and admins see it. No email, and nothing goes to a client.
   */
  async evaluateOverspend() {
    const activeCampaigns = await prisma.adEntity.findMany({
      where: { level: 'campaign', status: 'ACTIVE', dailyBudget: { not: null } },
      select: {
        id: true,
        name: true,
        adAccountId: true,
        dailyBudget: true,
        externalId: true,
      },
    });

    if (activeCampaigns.length === 0) return;

    const accountIds = [...new Set(activeCampaigns.map((c) => c.adAccountId))];
    const accounts = await prisma.adAccount.findMany({
      where: { id: { in: accountIds } },
      select: { id: true, organizationId: true, name: true, currency: true, timezoneName: true },
    });
    const accountById = new Map(accounts.map((a) => [a.id, a]));

    for (const campaign of activeCampaigns) {
      const account = accountById.get(campaign.adAccountId);
      if (!account || !campaign.dailyBudget) continue;

      const insight = await prisma.adInsightDaily.findFirst({
        where: {
          adAccountId: account.id,
          level: 'campaign',
          entityId: campaign.externalId,
          // Meta's day is the ad account's day.
          date: new Date(`${todayIn(account.timezoneName)}T00:00:00.000Z`),
        },
      });
      if (!insight) continue;

      const spend = Number(insight.spend);
      // The sync saves the budget as Meta sends it, in paise; spend is in rupees.
      const budget = fromMetaMinorUnits(Number(campaign.dailyBudget), account.currency);
      if (budget <= 0) continue;

      // budget_80: today's spend has reached 80% of daily budget
      if (spend >= budget * 0.8) {
        const pct = Math.round((spend / budget) * 100);
        const money = (value: number) => `${account.currency} ${value.toLocaleString('en-IN')}`;
        const subject = `Campaign "${campaign.name}" in ${account.name}`;
        await notificationService.campaignBudget80(
          account.organizationId,
          subject,
          `${subject} has spent ${money(spend)} today (${pct}% of its daily budget of ${money(budget)}).`
        );
      }
    }
  },

  async evaluateAdFatigue() {
    // Placeholder — frequency / CTR drop rules land with F14.
  },

  /**
   * Find inbox threads past slaDueAt with no first response; notify once and
   * stamp slaBreachedAt. Criteria match inbox UI `overdue` badge.
   */
  async evaluateSlaBreaches(): Promise<{ breached: number }> {
    const now = new Date();
    const overdue = await prisma.socialInboxThread.findMany({
      where: {
        slaDueAt: { lt: now },
        firstResponseAt: null,
        slaBreachedAt: null,
        status: 'open',
      },
      select: {
        id: true,
        organizationId: true,
        contactName: true,
        platform: true,
        slaDueAt: true,
      },
      orderBy: { slaDueAt: 'asc' },
      take: SLA_SWEEP_BATCH,
    });

    if (overdue.length === 0) {
      return { breached: 0 };
    }

    let breached = 0;
    for (const thread of overdue) {
      const who = thread.contactName?.trim() || 'Unknown contact';
      const due = thread.slaDueAt?.toISOString() ?? 'unknown';
      try {
        await notificationService.slaBreached(
          thread.organizationId,
          `SLA breached: ${thread.platform} thread with ${who} (due ${due}).`,
          `${socialSections.inbox.href}?thread=${thread.id}`
        );
        await prisma.socialInboxThread.update({
          where: { id: thread.id },
          data: { slaBreachedAt: now },
        });
        breached += 1;
      } catch (err) {
        console.error(`[alerts] SLA notify failed for thread ${thread.id}`, err);
      }
    }

    if (breached > 0) {
      console.log(`[alerts] SLA sweep flagged ${breached} thread(s)`);
    }
    return { breached };
  },

  async runAllAlerts() {
    console.log('[alerts] Evaluating proactive agency alerts...');
    try {
      await this.evaluateOverspend();
      await this.evaluateAdFatigue();
    } catch (err) {
      console.error('[alerts] Evaluation failed', err);
    }
  },

  /** @deprecated Use reportService.generateMonthlyPdf via social-reports-queue. */
  async generateMonthlyReport(customerId: string) {
    console.log(
      `[reports] Delegating monthly PDF for customer ${customerId} — use REPORT_JOB.generateMonthly`
    );
  },
};
