import 'server-only';
import { dayLabel } from '@/shared/lib/day-label';
import { resolveTimeZone, todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { fromMetaMinorUnits } from '../../config/ads';
import { socialSections } from '../../config/navigation';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { formatDayTime, providerLabel } from '../../lib/portal-calendar';
import { alertAboutChat } from '../notifications/chat-alert';
import { notificationService } from '../notifications/notification.service';
import { aboutClient } from '../notifications/post-reference';

const SLA_SWEEP_BATCH = 100;
/** Campaigns named in one budget alert; the rest are counted. */
const BUDGET_ALERT_CAMPAIGNS = 5;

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
   * One bell per ad account and day, listing the campaigns that spent 80% or more of their daily
   * budget. Later runs of the same day update that bell instead of adding one. Only owners and
   * admins see it. No email, and nothing goes to a client.
   */
  async evaluateOverspend() {
    const activeCampaigns = await prisma.adEntity.findMany({
      where: { level: 'campaign', status: 'ACTIVE', dailyBudget: { not: null } },
      select: { name: true, adAccountId: true, dailyBudget: true, externalId: true },
    });
    if (activeCampaigns.length === 0) return;

    const accounts = await prisma.adAccount.findMany({
      where: { id: { in: [...new Set(activeCampaigns.map((c) => c.adAccountId))] } },
      select: {
        id: true,
        organizationId: true,
        externalId: true,
        name: true,
        currency: true,
        timezoneName: true,
      },
    });

    for (const account of accounts) {
      const campaigns = activeCampaigns.filter((c) => c.adAccountId === account.id);
      // Meta's day is the ad account's day.
      const today = todayIn(account.timezoneName);
      const insights = await prisma.adInsightDaily.findMany({
        where: {
          adAccountId: account.id,
          level: 'campaign',
          entityId: { in: campaigns.map((c) => c.externalId) },
          date: new Date(`${today}T00:00:00.000Z`),
        },
        select: { entityId: true, spend: true },
      });
      const spendOf = new Map(insights.map((row) => [row.entityId, Number(row.spend)]));

      const over = campaigns
        .map((campaign) => {
          const spend = spendOf.get(campaign.externalId) ?? 0;
          // The sync saves the budget as Meta sends it, in paise; spend is in rupees.
          const budget = fromMetaMinorUnits(Number(campaign.dailyBudget), account.currency);
          return { name: campaign.name, spend, budget, share: budget > 0 ? spend / budget : 0 };
        })
        .filter((campaign) => campaign.share >= 0.8)
        .sort((a, b) => b.share - a.share);
      if (over.length === 0) continue;

      const money = (value: number) => `${account.currency} ${value.toLocaleString('en-IN')}`;
      const lines = over
        .slice(0, BUDGET_ALERT_CAMPAIGNS)
        .map(
          (c) =>
            `"${c.name}" ${money(c.spend)} of ${money(c.budget)} (${Math.round(c.share * 100)}%)`
        );
      if (over.length > lines.length) lines.push(`and ${over.length - lines.length} more`);

      // The number tells two accounts with the same name apart.
      const subject = `Daily campaign budgets in ${account.name} (${account.externalId.replace(/^act_/, '')}), ${dayLabel(today)}:`;
      await notificationService.campaignBudgets80(
        account.organizationId,
        subject,
        `${subject} ${over.length} campaign${over.length === 1 ? ' has' : 's have'} spent 80% or more of the budget for the day. ${lines.join(', ')}.`
      );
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
        customerId: true,
        contactName: true,
        platform: true,
        slaDueAt: true,
        assigneeId: true,
        kind: true,
      },
      orderBy: { slaDueAt: 'asc' },
      take: SLA_SWEEP_BATCH,
    });

    if (overdue.length === 0) {
      return { breached: 0 };
    }

    const [clients, organizations] = await Promise.all([
      prisma.socialCustomer.findMany({
        where: { id: { in: overdue.flatMap(({ customerId }) => customerId ?? []) } },
        select: { id: true, name: true },
      }),
      prisma.organization.findMany({
        where: { id: { in: [...new Set(overdue.map((thread) => thread.organizationId))] } },
        select: { id: true, timeZone: true },
      }),
    ]);
    const clientNames = new Map(clients.map(({ id, name }) => [id, name]));
    const timeZones = new Map(organizations.map(({ id, timeZone }) => [id, timeZone]));

    let breached = 0;
    for (const thread of overdue) {
      const who = thread.contactName?.trim() || 'someone';
      const timeZone = resolveTimeZone(timeZones.get(thread.organizationId));
      const due = thread.slaDueAt ? ` It was due ${formatDayTime(timeZone, thread.slaDueAt)}.` : '';
      try {
        await alertAboutChat(
          {
            organizationId: thread.organizationId,
            customerId: thread.customerId,
            type: 'sla_breached',
            // Also emailed, and it outlives the chat: a website visitor is never named in it.
            content:
              thread.platform === WEBSITE_PLATFORM
                ? 'A website visitor has waited too long for an answer.'
                : aboutClient(
                    clientNames.get(thread.customerId ?? ''),
                    `the reply to ${who} on ${providerLabel(thread.platform)} is late.${due}`
                  ),
            link: `${socialSections.inbox.href}?thread=${thread.id}`,
          },
          { assigneeId: thread.assigneeId, isComment: thread.kind === 'comment' }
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
