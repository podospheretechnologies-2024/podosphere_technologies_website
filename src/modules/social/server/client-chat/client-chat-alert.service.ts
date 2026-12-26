import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { mailer } from '@/shared/server/mailer';
import { CHAT_ALERT_MINUTES } from '../../config/client-chat';
import { approvalService } from '../approvals/approval.service';
import { notificationService } from '../notifications/notification.service';
import type { ChatTenant } from './client-chat.service';

/**
 * True for one caller per portal login in 15 minutes. The update is the lock, so two messages
 * sent at once cannot both send an email.
 */
async function claimEmail(tenant: ChatTenant, approverId: string, now: Date): Promise<boolean> {
  const key = { customerId: tenant.customerId, readerType: 'CLIENT', readerId: approverId } as const;
  const claim = async () => {
    const claimed = await prisma.socialClientMessageRead.updateMany({
      where: {
        ...key,
        organizationId: tenant.organizationId,
        OR: [
          { lastEmailedAt: null },
          { lastEmailedAt: { lt: new Date(now.getTime() - CHAT_ALERT_MINUTES * 60_000) } },
        ],
      },
      data: { lastEmailedAt: now },
    });
    return claimed.count > 0;
  };
  if (await claim()) return true;
  try {
    // No marker yet: this login never opened the chat.
    await prisma.socialClientMessageRead.create({
      data: {
        ...key,
        organizationId: tenant.organizationId,
        lastReadAt: new Date(0),
        lastEmailedAt: now,
      },
    });
    return true;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error;
    }
    // The marker exists: emailed a moment ago, or made just now by opening the chat.
    return claim();
  }
}

/** Alerts for new chat messages. Only ever called right after a person wrote one. */
export const clientChatAlertService = {
  async alertAgency(tenant: ChatTenant, customerName: string): Promise<void> {
    await notificationService.clientMessage(tenant.organizationId, {
      customerId: tenant.customerId,
      customerName,
    });
  },

  /** One email to each active portal login, at most one in 15 minutes. No WhatsApp. */
  async emailClient(tenant: ChatTenant, customerName: string): Promise<void> {
    if (!mailer.isConfigured()) return;
    const [approvers, organization] = await Promise.all([
      prisma.clientApprover.findMany({
        where: {
          organizationId: tenant.organizationId,
          customerId: tenant.customerId,
          disabledAt: null,
        },
        select: { id: true, email: true, passwordHash: true },
      }),
      prisma.organization.findUnique({
        where: { id: tenant.organizationId },
        select: { name: true },
      }),
    ]);
    const title = `New message from ${organization?.name ?? 'your agency'}`;
    const now = new Date();

    for (const approver of approvers) {
      if (!approver.email) continue;
      try {
        if (!(await claimEmail(tenant, approver.id, now))) continue;
        const result = await mailer.sendNotificationEmail({
          to: approver.email,
          subject: `[Client portal] ${title}`,
          title,
          body: [
            'Hi,',
            `There is a new message about ${customerName}. Open the chat in your portal to read it and reply.`,
            ...(approver.passwordHash
              ? []
              : ['The button signs you in. It works once and expires after 3 days.']),
          ].join('\n\n'),
          // The portal needs a login, so one without a password gets their own one-time link.
          actionUrl: approver.passwordHash
            ? `${getServerEnv().APP_URL.replace(/\/$/, '')}/portal/chat`
            : await approvalService.generateMagicLink(approver.id),
          actionLabel: 'Open chat',
        });
        // Not sent: let the next message try again.
        if (!result.ok) {
          await prisma.socialClientMessageRead.updateMany({
            where: {
              organizationId: tenant.organizationId,
              customerId: tenant.customerId,
              readerType: 'CLIENT',
              readerId: approver.id,
            },
            data: { lastEmailedAt: null },
          });
        }
      } catch (error) {
        console.error('[client-chat] email soft-fail', error);
      }
    }
  },
};
