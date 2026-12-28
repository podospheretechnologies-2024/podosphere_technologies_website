import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../../../notifications/notification.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const WARN_DAYS = 7;

/**
 * A LinkedIn login lasts 60 days and most apps cannot renew it, so somebody has to connect again.
 * Says so once, a week ahead. When the login does end, the channel turns to "Reconnect needed" like
 * every other one.
 */
export async function warnAboutEndingLogins(organizationId: string | undefined): Promise<void> {
  const now = Date.now();
  const channels = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: { in: ['linkedin', 'linkedin-page'] },
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      refreshToken: null,
      tokenExpiration: { gt: new Date(now), lt: new Date(now + WARN_DAYS * DAY_MS) },
    },
    select: { organizationId: true, customerId: true, name: true, tokenExpiration: true },
  });

  for (const channel of channels) {
    const day = channel.tokenExpiration!.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      timeZone: 'Asia/Kolkata',
    });
    const content = `The LinkedIn login of "${channel.name}" ends on ${day}. Reconnect the channel before then, or its posts will not go out.`;
    await notificationService
      .create({
        organizationId: channel.organizationId,
        type: 'alert',
        content,
        link: '/dashboard/social/channels',
        customerId: channel.customerId,
        dedupeHours: (WARN_DAYS + 1) * 24,
        dedupePrefix: content,
      })
      .catch((error) => console.error('[linkedin] expiry warning failed', error));
  }
}
