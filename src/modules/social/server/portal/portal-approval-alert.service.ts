import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { remindedWithinADay } from '../../lib/approval-reminder';
import { approvalService } from '../approvals/approval.service';
import { agencyWhatsAppService } from '../whatsapp/agency-whatsapp.service';
import { toWaId } from '../whatsapp/wa-id';

function portalUrl(): string {
  return `${getServerEnv().APP_URL.replace(/\/$/, '')}/portal/content`;
}

type AlertApprover = { id: string; passwordHash: string | null };

/** The portal needs a login, so an approver without a password gets their own one-time link. */
function approverLink(approver: AlertApprover): Promise<string> {
  return approver.passwordHash
    ? Promise.resolve(portalUrl())
    : approvalService.generateMagicLink(approver.id);
}

function enabledApprovers(organizationId: string, customerId: string) {
  return prisma.clientApprover.findMany({
    where: { organizationId, customerId, disabledAt: null },
    select: { id: true, email: true, phone: true, passwordHash: true },
  });
}

export const portalApprovalAlertService = {
  /**
   * Email every enabled approver what is waiting. True when at least one email went out.
   * `reminder` is the email of the WhatsApp reminder switch; clients with the reminder by email and
   * chat get that from approval-reminder.service instead.
   */
  async emailApprovers(
    organizationId: string,
    customerId: string,
    { reminder = false }: { reminder?: boolean } = {}
  ): Promise<boolean> {
    const [approvers, customer, waiting] = await Promise.all([
      enabledApprovers(organizationId, customerId),
      prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { name: true, approvalReminderEnabled: true, approvalReminderLastAt: true },
      }),
      prisma.socialPost.count({
        where: {
          organizationId,
          customerId,
          deletedAt: null,
          parentPostId: null,
          state: 'DRAFT',
          approvalStep: 'CLIENT',
        },
      }),
    ]);

    if (waiting === 0) return false;
    // The client has the reminder by email and chat: the WhatsApp reminder must not email them too.
    if (
      reminder &&
      (customer?.approvalReminderEnabled ||
        remindedWithinADay(customer?.approvalReminderLastAt ?? null, new Date()))
    ) {
      return false;
    }

    const brand = customer?.name ?? 'your brand';
    const countLabel = waiting === 1 ? '1 post is' : `${waiting} posts are`;
    const title = `${countLabel} waiting for your approval`;

    let sent = false;
    for (const approver of approvers) {
      if (!approver.email) continue;
      try {
        const result = await sendNotificationEmail({
          to: approver.email,
          subject: `[Client portal] ${reminder ? 'Reminder: ' : ''}${title}`,
          title,
          body: [
            'Hi,',
            `${countLabel} waiting for your approval for ${brand}. Open the portal to review.`,
            ...(approver.passwordHash
              ? []
              : ['The button signs you in. It works once and expires after 3 days.']),
          ].join('\n\n'),
          actionUrl: await approverLink(approver),
          actionLabel: 'Review posts',
        });
        sent ||= result.ok;
      } catch (err) {
        console.error('[portal-alert] email soft-fail', err);
      }
    }
    return sent;
  },

  /**
   * Posts reached CLIENT approval: email every enabled portal login once, and send the WhatsApp
   * approval template when the client's switch is on. Call it once per batch, not per post.
   */
  async notifyClientApprovalNeeded(organizationId: string, customerId: string): Promise<void> {
    await this.emailApprovers(organizationId, customerId);

    const recipients: { to: string; buttonUrlParam?: string }[] = [];
    for (const approver of await enabledApprovers(organizationId, customerId)) {
      const to = toWaId(approver.phone);
      if (!to) continue;
      if (approver.passwordHash) {
        recipients.push({ to });
        continue;
      }
      // Only ever in the button: message text is stored in the chat, a sign-in token must not be.
      const link = new URL(await approvalService.generateMagicLink(approver.id));
      recipients.push({ to, buttonUrlParam: `${link.pathname}${link.search}`.slice(1) });
    }
    await agencyWhatsAppService.sendApprovalAlert(organizationId, customerId, recipients);
  },
};
