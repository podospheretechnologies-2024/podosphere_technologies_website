import 'server-only';
import { z } from 'zod';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { ownedWhere } from '@/shared/server/own-scope';
import type { InboxReport } from '../../types/inbox-tools';
import { buildInboxReport, reportDays } from './inbox-report';
import { DEFAULT_INBOX_SLA_HOURS } from './inbox.schema';

const MESSAGES_MAX = 20_000;

export const inboxReportDaysSchema = z
  .enum(['7', '30'], 'Pick 7 or 30 days')
  .transform((days) => (days === '7' ? 7 : 30));

/** How fast people got an answer in the last days, today included. */
export async function inboxReport(
  scope: ClientScope,
  days: 7 | 30,
  now = new Date()
): Promise<InboxReport> {
  const organization = await prisma.organization.findUnique({
    where: { id: scope.organizationId },
    select: { timeZone: true },
  });
  const timeZone = resolveTimeZone(organization?.timeZone);
  const calendar = reportDays(days, timeZone, now);
  const from = calendar[0].startsAt;

  // Newest first, so that a very busy inbox loses its oldest days and not today.
  const messages = await prisma.socialInboxMessage.findMany({
    where: { createdAt: { gte: from, lte: now }, thread: ownedWhere(scope, 'thread') },
    orderBy: { createdAt: 'desc' },
    take: MESSAGES_MAX + 1,
    select: {
      threadId: true,
      direction: true,
      kind: true,
      sentBy: true,
      body: true,
      createdAt: true,
      thread: {
        select: {
          platform: true,
          kind: true,
          status: true,
          hiddenAt: true,
          closedAt: true,
          customerId: true,
          customer: { select: { name: true } },
        },
      },
    },
  });

  return {
    days,
    from: from.toISOString(),
    to: now.toISOString(),
    targetHours: DEFAULT_INBOX_SLA_HOURS,
    ...buildInboxReport(messages.slice(0, MESSAGES_MAX).reverse(), {
      days: calendar,
      targetHours: DEFAULT_INBOX_SLA_HOURS,
    }),
    partial: messages.length > MESSAGES_MAX,
  };
}
