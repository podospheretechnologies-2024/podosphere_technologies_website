import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { z } from 'zod';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { organizationScope, scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { mailer } from '@/shared/server/mailer';
import { formatMoneyParts, type MoneyPart } from '../../lib/money-parts';
import type { SendWhatsAppInput, WhatsAppTemplate } from '../../types/whatsapp';
import type {
  WhatsAppAdChatRow,
  WhatsAppAgencyNotify,
  WhatsAppClientNotify,
} from '../../types/whatsapp-agency';
import { selectReminderPayments } from './payment-reminder-sources';
import { isTemplateRefused } from './send-retry';
import { toWaId } from './wa-id';
import { whatsappService } from './whatsapp.service';

const templateName = z.string().trim().max(120).nullable();
const templateLanguage = z.string().trim().max(16).nullable();

export const saveAgencyNotifySchema = z.object({
  reportTemplate: templateName,
  reportLanguage: templateLanguage,
  approvalTemplate: templateName,
  approvalLanguage: templateLanguage,
  paymentTemplate: templateName,
  paymentLanguage: templateLanguage,
});

export const saveClientNotifySchema = z.object({
  customerId: z.string().min(1),
  phone: z.string().trim().max(32).nullable(),
  reportEnabled: z.boolean(),
  approvalEnabled: z.boolean(),
  paymentEnabled: z.boolean(),
});

const SENDER = 'Agency notify';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Stop nagging after this many reminders for the same set of waiting posts. */
const MAX_APPROVAL_REMINDERS = 3;

function toAgency(row: {
  reportTemplate: string | null;
  reportLanguage: string | null;
  approvalTemplate: string | null;
  approvalLanguage: string | null;
  paymentTemplate: string | null;
  paymentLanguage: string | null;
} | null): WhatsAppAgencyNotify {
  return {
    reportTemplate: row?.reportTemplate ?? null,
    reportLanguage: row?.reportLanguage ?? null,
    approvalTemplate: row?.approvalTemplate ?? null,
    approvalLanguage: row?.approvalLanguage ?? null,
    paymentTemplate: row?.paymentTemplate ?? null,
    paymentLanguage: row?.paymentLanguage ?? null,
  };
}

function absoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = getServerEnv().APP_URL.replace(/\/$/, '');
  return `${base}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;
}

function portalContentUrl(): string {
  return absoluteUrl('/portal/content');
}

type TemplateInput = Omit<
  Extract<SendWhatsAppInput, { type: 'template' }>,
  'type' | 'to' | 'templateName' | 'language'
>;

/** `valuesOf` fills the template as it is; called again when Meta has a newer one than we saved. */
type ValuesOf = (template: WhatsAppTemplate | undefined) => TemplateInput;

/**
 * One approved template to a client, from the agency number. The client's own connection is only
 * used when the picked template is approved there and not on the agency number, also when that only
 * turns out at the send.
 */
async function templateSender(
  organizationId: string,
  customerId: string,
  templateName: string,
  language: string
) {
  const scope = organizationScope(organizationId, customerId);
  const options = { sending: { name: templateName, language } };
  // A pending or paused copy on one number must not hide the approved one on the other.
  const matches = (item: { name: string; language: string; status: string }) =>
    item.name === templateName && item.language === language && item.status === 'APPROVED';
  const onAgency = (
    await whatsappService
      .agencyTemplates(organizationId, options)
      .catch((error): WhatsAppTemplate[] => {
        console.error(`[agency-wa] agency templates failed: ${errorText(error)}`);
        return [];
      })
  ).find(matches);
  const findOnClient = async () =>
    (await whatsappService.templates(scope, options).catch((): WhatsAppTemplate[] => [])).find(
      matches
    );
  let onClient = onAgency ? undefined : await findOnClient();

  return {
    async send(to: string, valuesOf: ValuesOf): Promise<void> {
      const message = (template: WhatsAppTemplate | undefined) => ({
        type: 'template' as const,
        to,
        templateName,
        language,
        ...valuesOf(template),
      });
      const from = { senderName: SENDER, valuesFor: valuesOf };
      if (!onClient) {
        try {
          await whatsappService.sendFromAgency(organizationId, message(onAgency), from);
          return;
        } catch (error) {
          // Only when it certainly did not go out, e.g. the agency's copy was paused meanwhile.
          if (!onAgency || !isTemplateRefused(error)) throw error;
          onClient = await findOnClient();
          if (!onClient) throw error;
        }
      }
      await whatsappService.send(scope, message(onClient), from);
    },
  };
}

const APPROVAL_CLIENT_SELECT = {
  id: true,
  name: true,
  organizationId: true,
  whatsappPhone: true,
  whatsappApprovalLastAt: true,
  whatsappApprovalRemindCount: true,
  whatsappApprovalRemindKey: true,
} as const;

type ApprovalClient = Prisma.SocialCustomerGetPayload<{ select: typeof APPROVAL_CLIENT_SELECT }>;

/** `buttonUrlParam` replaces the portal path in the template's link button. */
export type ApprovalRecipient = { to: string; buttonUrlParam?: string };

/** WhatsApp approval template to each number. True when at least one was sent. */
async function sendApprovalTemplate(
  client: ApprovalClient,
  agency: WhatsAppAgencyNotify,
  waiting: number,
  recipients: ApprovalRecipient[]
): Promise<boolean> {
  if (!agency.approvalTemplate || !agency.approvalLanguage || recipients.length === 0) return false;
  const { send } = await templateSender(
    client.organizationId,
    client.id,
    agency.approvalTemplate,
    agency.approvalLanguage
  );
  const pool = [client.name, String(waiting), portalContentUrl()];
  let sent = false;
  for (const { to, buttonUrlParam } of recipients) {
    try {
      await send(to, (template) => ({
        variables: pool.slice(0, template?.variables.length ?? 2),
        buttonUrlParams:
          (template?.buttonUrlParamCount ?? 0) > 0
            ? [buttonUrlParam ?? 'portal/content']
            : undefined,
      }));
      sent = true;
    } catch (error) {
      console.error(`[agency-wa] approval remind failed client=${client.id}: ${errorText(error)}`);
    }
  }
  return sent;
}

/**
 * One approval message to a client with posts waiting: at most one a day, and at most 3 for the
 * same set of posts, counted over WhatsApp and email together. `recipients` are extra numbers
 * for the first alert; without them this is the hourly reminder run.
 */
async function remindApproval(
  client: ApprovalClient,
  agency: WhatsAppAgencyNotify,
  now: Date,
  recipients?: ApprovalRecipient[]
): Promise<boolean> {
  const lastAt = client.whatsappApprovalLastAt;
  if (lastAt && now.getTime() - lastAt.getTime() < DAY_MS) return false;

  const pendingPosts = await prisma.socialPost.findMany({
    where: {
      organizationId: client.organizationId,
      customerId: client.id,
      deletedAt: null,
      state: 'DRAFT',
      approvalStep: 'CLIENT',
    },
    select: { id: true, parentPostId: true, updatedAt: true },
    orderBy: { id: 'asc' },
  });
  if (pendingPosts.length === 0) {
    if (client.whatsappApprovalRemindCount > 0 || client.whatsappApprovalRemindKey) {
      await prisma.socialCustomer.update({
        where: { id: client.id },
        data: { whatsappApprovalRemindCount: 0, whatsappApprovalRemindKey: null },
      });
    }
    return false;
  }

  const remindKey = createHash('sha256')
    .update(pendingPosts.map((post) => post.id).join(','))
    .digest('hex')
    .slice(0, 40);
  const sameBatch = client.whatsappApprovalRemindKey === remindKey;
  const remindCount = sameBatch ? client.whatsappApprovalRemindCount : 0;
  if (remindCount >= MAX_APPROVAL_REMINDERS) return false;

  // Claimed before sending, so two posts sent to the client together cause one message.
  const claimed = await prisma.socialCustomer.updateMany({
    where: { id: client.id, whatsappApprovalLastAt: lastAt },
    data: { whatsappApprovalLastAt: now },
  });
  if (claimed.count === 0) return false;

  const byNumber = new Map<string, ApprovalRecipient>();
  const clientNumber = toWaId(client.whatsappPhone);
  if (clientNumber) byNumber.set(clientNumber, { to: clientNumber });
  for (const recipient of recipients ?? []) byNumber.set(recipient.to, recipient);
  const waiting = pendingPosts.filter((post) => !post.parentPostId).length;
  const whatsappSent = await sendApprovalTemplate(client, agency, waiting, [...byNumber.values()]);

  // An email already went out when the posts were sent to the client, so only a day later.
  const newest = Math.max(...pendingPosts.map((post) => post.updatedAt.getTime()));
  let emailSent = false;
  if (!recipients && mailer.isConfigured() && now.getTime() - newest >= DAY_MS) {
    // Imported here because the alert service imports this file.
    const { portalApprovalAlertService } = await import('../portal/portal-approval-alert.service');
    emailSent = await portalApprovalAlertService.emailApprovers(client.organizationId, client.id, {
      reminder: true,
    });
  }
  if (!whatsappSent && !emailSent) {
    await prisma.socialCustomer.update({
      where: { id: client.id },
      data: { whatsappApprovalLastAt: lastAt },
    });
    return false;
  }

  await prisma.socialCustomer.update({
    where: { id: client.id },
    data: {
      whatsappApprovalRemindKey: remindKey,
      whatsappApprovalRemindCount: remindCount + 1,
    },
  });
  return true;
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Reminders only go out between 10:00 and 19:00 India time, never in the night. */
function insideSendingHours(now: Date): boolean {
  const istHour = new Date(now.getTime() + 5.5 * 60 * 60 * 1000).getUTCHours();
  return istHour >= 10 && istHour < 19;
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : 'Could not send').slice(0, 500);
}

export const agencyWhatsAppService = {
  async getAgencyNotify(organizationId: string): Promise<WhatsAppAgencyNotify> {
    const row = await prisma.socialWhatsAppAgencyNotify.findUnique({ where: { organizationId } });
    return toAgency(row);
  },

  async saveAgencyNotify(
    organizationId: string,
    body: z.infer<typeof saveAgencyNotifySchema>
  ): Promise<WhatsAppAgencyNotify> {
    const row = await prisma.socialWhatsAppAgencyNotify.upsert({
      where: { organizationId },
      create: { organizationId, ...body },
      update: body,
    });
    return toAgency(row);
  },

  async listClientNotify(
    organizationId: string,
    clientIds: 'all' | string[]
  ): Promise<WhatsAppClientNotify[]> {
    const rows = await prisma.socialCustomer.findMany({
      where: {
        organizationId,
        deletedAt: null,
        ...(clientIds === 'all' ? {} : { id: { in: clientIds } }),
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        whatsappPhone: true,
        whatsappReportEnabled: true,
        whatsappApprovalEnabled: true,
        whatsappPaymentEnabled: true,
      },
    });
    return rows.map((row) => ({
      customerId: row.id,
      customerName: row.name,
      phone: row.whatsappPhone,
      reportEnabled: row.whatsappReportEnabled,
      approvalEnabled: row.whatsappApprovalEnabled,
      paymentEnabled: row.whatsappPaymentEnabled,
    }));
  },

  async saveClientNotify(
    organizationId: string,
    body: z.infer<typeof saveClientNotifySchema>
  ): Promise<WhatsAppClientNotify> {
    if (body.phone && !toWaId(body.phone)) {
      throw new HttpError(400, 'Client WhatsApp number needs a country code, e.g. +9198…');
    }
    // Approval reminders also go out by email, so they can be on without a number.
    const needsNumber =
      body.reportEnabled || body.paymentEnabled || (body.approvalEnabled && !mailer.isConfigured());
    if (needsNumber && !toWaId(body.phone)) {
      throw new HttpError(400, 'Add a WhatsApp number before switching a reminder on');
    }
    const row = await prisma.socialCustomer.updateMany({
      where: { id: body.customerId, organizationId, deletedAt: null },
      data: {
        whatsappPhone: body.phone || null,
        whatsappReportEnabled: body.reportEnabled,
        whatsappApprovalEnabled: body.approvalEnabled,
        whatsappPaymentEnabled: body.paymentEnabled,
      },
    });
    if (row.count === 0) throw new HttpError(404, 'Client not found');
    const client = await prisma.socialCustomer.findFirstOrThrow({
      where: { id: body.customerId, organizationId },
      select: {
        id: true,
        name: true,
        whatsappPhone: true,
        whatsappReportEnabled: true,
        whatsappApprovalEnabled: true,
        whatsappPaymentEnabled: true,
      },
    });
    return {
      customerId: client.id,
      customerName: client.name,
      phone: client.whatsappPhone,
      reportEnabled: client.whatsappReportEnabled,
      approvalEnabled: client.whatsappApprovalEnabled,
      paymentEnabled: client.whatsappPaymentEnabled,
    };
  },

  /** Where the monthly report template would go for this client; null when it is not switched on. */
  async monthlyReportTarget(
    organizationId: string,
    customerId: string
  ): Promise<{ to: string; template: string; language: string } | null> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { whatsappPhone: true, whatsappReportEnabled: true },
    });
    const to = toWaId(customer?.whatsappPhone);
    if (!customer?.whatsappReportEnabled || !to) return null;

    const agency = await this.getAgencyNotify(organizationId);
    if (!agency.reportTemplate || !agency.reportLanguage) return null;
    return { to, template: agency.reportTemplate, language: agency.reportLanguage };
  },

  /**
   * A monthly PDF the agency chose to send: on WhatsApp too when the client switch is on.
   * Returns the number it went to, or null when nothing went out. Never throws.
   */
  async sendMonthlyReport(opts: {
    organizationId: string;
    customerId: string;
    clientName: string;
    title: string;
    periodLabel: string;
    pdfUrl: string | null;
    leads: number;
    /**
     * One amount per currency, null when the client may not see it; `costPerLead` is empty when
     * there is none.
     */
    spend: MoneyPart[] | null;
    costPerLead: MoneyPart[];
  }): Promise<string | null> {
    try {
      const target = await this.monthlyReportTarget(opts.organizationId, opts.customerId);
      if (!target || !opts.pdfUrl) return null;

      const pool = [
        opts.clientName,
        String(opts.leads),
        opts.spend ? formatMoneyParts(opts.spend) || '₹0' : '-',
        formatMoneyParts(opts.costPerLead) || '-',
      ];
      const { send } = await templateSender(
        opts.organizationId,
        opts.customerId,
        target.template,
        target.language
      );
      const headerDocumentUrl = absoluteUrl(opts.pdfUrl);
      await send(target.to, (template) => ({
        variables: pool.slice(0, template?.variables.length ?? pool.length),
        headerDocumentUrl,
        headerDocumentFilename: `${opts.title.replace(/[^\w.-]+/g, '_')}.pdf`,
      }));
      return target.to;
    } catch (error) {
      console.error(
        `[agency-wa] monthly report failed customer=${opts.customerId}: ${errorText(error)}`
      );
      return null;
    }
  },

  /**
   * What `sendApprovalAlert` would do for this client, to say it before someone presses Send: null
   * when no WhatsApp message goes, `later` outside the sending hours or within a day of the last one.
   */
  async approvalAlertPlan(
    organizationId: string,
    customerId: string
  ): Promise<'now' | 'later' | null> {
    const client = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null, whatsappApprovalEnabled: true },
      select: {
        whatsappPhone: true,
        whatsappApprovalLastAt: true,
        approvers: { where: { disabledAt: null }, select: { phone: true } },
      },
    });
    if (!client) return null;
    const { approvalTemplate, approvalLanguage } = await this.getAgencyNotify(organizationId);
    const phones = [client.whatsappPhone, ...client.approvers.map((approver) => approver.phone)];
    if (!approvalTemplate || !approvalLanguage || !phones.some((phone) => toWaId(phone))) {
      return null;
    }
    const now = new Date();
    const last = client.whatsappApprovalLastAt;
    const spaced = !last || now.getTime() - last.getTime() >= DAY_MS;
    if (spaced && insideSendingHours(now)) return 'now';
    // The hourly run that sends it later only writes to the client's own number.
    return toWaId(client.whatsappPhone) ? 'later' : null;
  },

  /**
   * Posts were just sent to the client: WhatsApp them now instead of at the next hourly run.
   * Same switch, hours, spacing and count as the reminders. Never throws.
   */
  async sendApprovalAlert(
    organizationId: string,
    customerId: string,
    recipients: ApprovalRecipient[]
  ): Promise<void> {
    try {
      const now = new Date();
      if (!insideSendingHours(now)) return;
      const client = await prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null, whatsappApprovalEnabled: true },
        select: APPROVAL_CLIENT_SELECT,
      });
      if (!client) return;
      await remindApproval(client, await this.getAgencyNotify(organizationId), now, recipients);
    } catch (error) {
      console.error(`[agency-wa] approval alert failed client=${customerId}: ${errorText(error)}`);
    }
  },

  /** Hourly: remind clients with posts waiting on approval, by WhatsApp and email (see `remindApproval`). */
  async runApprovalReminders(): Promise<{ sent: number }> {
    const now = new Date();
    if (!insideSendingHours(now)) return { sent: 0 };
    const agencyByOrg = new Map<string, WhatsAppAgencyNotify>();
    const clients = await prisma.socialCustomer.findMany({
      where: { deletedAt: null, whatsappApprovalEnabled: true },
      select: APPROVAL_CLIENT_SELECT,
    });
    let sent = 0;
    for (const client of clients) {
      try {
        let agency = agencyByOrg.get(client.organizationId);
        if (!agency) {
          agency = await this.getAgencyNotify(client.organizationId);
          agencyByOrg.set(client.organizationId, agency);
        }
        if (await remindApproval(client, agency, now)) sent += 1;
      } catch (error) {
        console.error(
          `[agency-wa] approval remind failed client=${client.id}: ${errorText(error)}`
        );
      }
    }
    return { sent };
  },

  /**
   * Payment due in 3 days or today, for clients with the switch on.
   * At most one reminder per client per day: the job runs hourly, and a client with two
   * payments due must not get a message every hour.
   */
  async runPaymentReminders(): Promise<{ sent: number }> {
    const now = new Date();
    if (!insideSendingHours(now)) return { sent: 0 };
    const today = startOfUtcDay(now);
    const inThree = new Date(today.getTime() + 3 * DAY_MS);
    const dayKey = today.toISOString().slice(0, 10);
    const payments = await prisma.opsPayment.findMany({
      where: {
        deletedAt: null,
        paidAt: null,
        dueDate: { in: [today, inThree] },
        client: { deletedAt: null, socialCustomerId: { not: null } },
      },
      orderBy: { dueDate: 'asc' },
      include: {
        client: {
          select: {
            socialCustomerId: true,
            name: true,
            organizationId: true,
            externalSource: true,
            status: true,
          },
        },
      },
    });

    // One message per client: total of what is due, and the earliest due date.
    const byCustomer = new Map<
      string,
      { organizationId: string; total: number; hasAmount: boolean; dueDate: Date }
    >();
    for (const payment of await selectReminderPayments(payments)) {
      const customerId = payment.client.socialCustomerId;
      if (!customerId || !payment.dueDate) continue;
      const entry = byCustomer.get(customerId) ?? {
        organizationId: payment.organizationId,
        total: 0,
        hasAmount: false,
        dueDate: payment.dueDate,
      };
      if (payment.amount != null) {
        entry.total += Number(payment.amount);
        entry.hasAmount = true;
      }
      byCustomer.set(customerId, entry);
    }

    let sent = 0;
    for (const [customerId, due] of byCustomer) {
      const customer = await prisma.socialCustomer.findFirst({
        where: {
          id: customerId,
          organizationId: due.organizationId,
          deletedAt: null,
          whatsappPaymentEnabled: true,
        },
        select: { id: true, name: true, whatsappPhone: true, whatsappPaymentLastKey: true },
      });
      const to = toWaId(customer?.whatsappPhone);
      if (!customer || !to) continue;
      if (customer.whatsappPaymentLastKey === dayKey) continue;

      const agency = await this.getAgencyNotify(due.organizationId);
      if (!agency.paymentTemplate || !agency.paymentLanguage) continue;

      const amount = due.hasAmount ? `₹${due.total.toLocaleString('en-IN')}` : 'your invoice';
      const dueText = due.dueDate.toISOString().slice(0, 10);
      try {
        const { send } = await templateSender(
          due.organizationId,
          customer.id,
          agency.paymentTemplate,
          agency.paymentLanguage
        );
        const pool = [customer.name, amount, dueText];
        await send(to, (template) => ({
          variables: pool.slice(0, template?.variables.length ?? pool.length),
        }));
        await prisma.socialCustomer.update({
          where: { id: customer.id },
          data: { whatsappPaymentLastKey: dayKey },
        });
        sent += 1;
      } catch (error) {
        console.error(
          `[agency-wa] payment remind failed client=${customer.id}: ${errorText(error)}`
        );
      }
    }
    return { sent };
  },

  /** Click-to-WhatsApp ad performance for the selected client scope. */
  async adChatSummary(scope: ClientScope): Promise<WhatsAppAdChatRow[]> {
    const where = {
      ...scopeWhere(scope),
      adSourceId: { not: null },
    };
    const conversations = await prisma.whatsAppConversation.findMany({
      where,
      select: {
        adSourceId: true,
        adHeadline: true,
        lastInboundAt: true,
        waId: true,
      },
    });

    const byAd = new Map<
      string,
      { headline: string; chats: number; replies: number; waIds: Set<string> }
    >();
    for (const row of conversations) {
      const id = row.adSourceId!;
      const entry = byAd.get(id) ?? {
        headline: row.adHeadline || 'WhatsApp ad',
        chats: 0,
        replies: 0,
        waIds: new Set<string>(),
      };
      entry.chats += 1;
      if (row.lastInboundAt) entry.replies += 1;
      entry.waIds.add(row.waId);
      if (row.adHeadline) entry.headline = row.adHeadline;
      byAd.set(id, entry);
    }

    const wonByWaId = await prisma.socialLead.findMany({
      where: {
        ...scopeWhere(scope),
        source: 'whatsapp_ad',
        stage: 'won',
        waId: { not: null },
      },
      select: { waId: true },
    });
    const wonIds = new Set(wonByWaId.map((row) => row.waId).filter(Boolean) as string[]);

    return [...byAd.entries()]
      .map(([adSourceId, entry]) => ({
        adSourceId,
        adHeadline: entry.headline,
        chatsStarted: entry.chats,
        replies: entry.replies,
        leadsWon: [...entry.waIds].filter((id) => wonIds.has(id)).length,
      }))
      .sort((a, b) => b.chatsStarted - a.chatsStarted);
  },
};
