import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import { mailer } from '@/shared/server/mailer';
import {
  approvalReminderText,
  nextApprovalReminder,
  REMINDER_SENDER,
  WAITING_POSTS_PATH,
  type WaitingPost,
} from '../../lib/approval-reminder';
import type { ApprovalReminderSettings } from '../../types/client';
import { approvalService } from '../approvals/approval.service';
import {
  clientChatService,
  fixedTabLevel,
  type ChatTenant,
} from '../client-chat/client-chat.service';

const DAY_MS = 24 * 60 * 60 * 1000;

function calendarUrl(): string {
  return `${getServerEnv().APP_URL.replace(/\/$/, '')}${WAITING_POSTS_PATH}`;
}

/** Counted per post like the client's calendar, not per channel. */
async function loadWaiting(tenant: ChatTenant): Promise<WaitingPost[]> {
  const rows = await prisma.socialPost.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      deletedAt: null,
      parentPostId: null,
      state: 'DRAFT',
      approvalStep: 'CLIENT',
    },
    select: { group: true, publishDate: true, updatedAt: true },
    orderBy: { publishDate: 'asc' },
  });
  const posts = new Map<string, WaitingPost>();
  for (const { group, publishDate, updatedAt } of rows) {
    const known = posts.get(group);
    if (!known) posts.set(group, { group, publishDate, since: updatedAt });
    else if (updatedAt > known.since) known.since = updatedAt;
  }
  return [...posts.values()];
}

async function loadClient(tenant: ChatTenant) {
  const client = await prisma.socialCustomer.findFirst({
    where: { id: tenant.customerId, organizationId: tenant.organizationId, deletedAt: null },
    select: {
      name: true,
      portalTabs: true,
      approvalReminderEnabled: true,
      approvalReminderLastAt: true,
      whatsappApprovalLastAt: true,
      organization: { select: { timeZone: true } },
    },
  });
  if (!client) return null;
  return {
    name: client.name,
    enabled: client.approvalReminderEnabled,
    lastAt: client.approvalReminderLastAt,
    // The WhatsApp switch also sends the reminder email while this one is off, and it may have been
    // turned off just now, so its last message counts either way.
    whatsappLastAt: client.whatsappApprovalLastAt,
    canApprove: fixedTabLevel('content', client.portalTabs) === 'act',
    chat: fixedTabLevel('chat', client.portalTabs) !== 'off',
    timeZone: resolveTimeZone(client.organization.timeZone),
  };
}

function loadLogins(tenant: ChatTenant) {
  return prisma.clientApprover.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      disabledAt: null,
    },
    select: { id: true, email: true, passwordHash: true },
    orderBy: { createdAt: 'asc' },
  });
}

/** Times of the reminders that count, except the one being sent. */
async function loadReminders(tenant: ChatTenant, exceptId?: string): Promise<Date[]> {
  const rows = await prisma.socialApprovalReminder.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      status: { not: 'failed' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map((row) => row.createdAt);
}

/**
 * What a reminder would say right now, or null when none may go out: the switch is off, the client
 * cannot approve, nothing waits, or it is not time yet.
 */
async function currentReminder(
  tenant: ChatTenant,
  now: Date,
  claimed?: { id: string; lastAt: Date | null }
) {
  const client = await loadClient(tenant);
  if (!client?.enabled || !client.canApprove) return null;
  const posts = await loadWaiting(tenant);
  if (posts.length === 0) return null;
  const nextAt = nextApprovalReminder({
    posts,
    reminders: await loadReminders(tenant, claimed?.id),
    lastAt: claimed ? claimed.lastAt : client.lastAt,
    now,
    timeZone: client.timeZone,
  });
  if (!nextAt || nextAt > now) return null;
  return {
    client,
    waiting: posts.length,
    text: approvalReminderText({
      brand: client.name,
      posts,
      now,
      timeZone: client.timeZone,
      calendarUrl: calendarUrl(),
    }),
  };
}

/** The log row, for the one caller that may send. The update is the lock between two workers. */
async function claim(
  tenant: ChatTenant,
  lastAt: Date | null,
  now: Date,
  waiting: number
): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.socialCustomer.updateMany({
      where: {
        id: tenant.customerId,
        organizationId: tenant.organizationId,
        deletedAt: null,
        approvalReminderEnabled: true,
        approvalReminderLastAt: lastAt,
      },
      data: { approvalReminderLastAt: now },
    });
    if (count === 0) return null;
    const row = await tx.socialApprovalReminder.create({
      data: {
        organizationId: tenant.organizationId,
        customerId: tenant.customerId,
        waiting,
        createdAt: now,
      },
      select: { id: true },
    });
    return row.id;
  });
}

/** Only the kind of error: a mail error could repeat the message, which holds a sign-in link. */
function logFailure(what: string, tenant: ChatTenant, error: unknown): void {
  const kind = error instanceof Error ? error.name : 'unknown error';
  console.error(`[approval-reminder] ${what} failed client=${tenant.customerId}: ${kind}`);
}

async function remindClient(tenant: ChatTenant, clock: () => Date): Promise<boolean> {
  const now = clock();
  const plan = await currentReminder(tenant, now);
  if (!plan) return false;
  const logins = await loadLogins(tenant);
  const mail = mailer.isConfigured();
  // Without a login nobody could open the calendar, or read the chat.
  if (logins.length === 0 || (!mail && !plan.client.chat)) return false;

  const lastAt = plan.client.lastAt;
  const id = await claim(tenant, lastAt, now, plan.waiting);
  if (!id) return false;
  // Asked again before every message: somebody may approve or switch it off in between, or the
  // evening begins.
  const recheck = () => currentReminder(tenant, clock(), { id, lastAt });

  let chat = false;
  let emails = 0;
  let tried = false;
  try {
    const current = await recheck();
    if (current?.client.chat) {
      tried = true;
      await clientChatService.postAutomatic(tenant, REMINDER_SENDER, current.text.chat);
      chat = true;
    }
  } catch (error) {
    logFailure('chat', tenant, error);
  }
  for (const login of mail ? logins : []) {
    try {
      const current = await recheck();
      if (!current) break;
      tried = true;
      const { text } = current;
      const result = await mailer.sendNotificationEmail({
        to: login.email,
        subject: text.subject,
        title: text.title,
        body: login.passwordHash ? text.body : `${text.body}\n\n${text.signInNote}`,
        // The portal needs a login, so one without a password gets their own one-time link.
        actionUrl: login.passwordHash
          ? calendarUrl()
          : await approvalService.generateMagicLink(login.id, { openCalendar: true }),
        actionLabel: text.button,
      });
      if (result.ok) emails += 1;
    } catch (error) {
      logFailure('email', tenant, error);
    }
  }

  if (!tried) {
    // Approved or switched off in the meantime: as if this run never happened.
    await prisma.$transaction([
      prisma.socialApprovalReminder.delete({ where: { id } }),
      prisma.socialCustomer.updateMany({
        where: {
          id: tenant.customerId,
          organizationId: tenant.organizationId,
          approvalReminderLastAt: now,
        },
        data: { approvalReminderLastAt: lastAt },
      }),
    ]);
    return false;
  }
  const sent = chat || emails > 0;
  // A failed one keeps its claim, so it is tried again a day later and not every hour.
  await prisma.socialApprovalReminder.update({
    where: { id },
    data: { status: sent ? 'sent' : 'failed', emails, chat },
  });
  return sent;
}

function example(now: Date) {
  return [3, 5, 8].map((days) => ({ publishDate: new Date(now.getTime() + days * DAY_MS) }));
}

export const approvalReminderService = {
  /** The switch of one client, and exactly what the client would read. Sends nothing. */
  async get(organizationId: string, customerId: string): Promise<ApprovalReminderSettings> {
    const tenant = { organizationId, customerId };
    const client = await loadClient(tenant);
    if (!client) throw new HttpError(404, 'Client not found');
    const [posts, logins, reminders, last] = await Promise.all([
      loadWaiting(tenant),
      loadLogins(tenant),
      loadReminders(tenant),
      prisma.socialApprovalReminder.findFirst({
        where: tenant,
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, emails: true, chat: true, status: true },
      }),
    ]);
    const now = new Date();
    const { timeZone } = client;
    const email = mailer.isConfigured() && logins.length > 0;
    const problem =
      logins.length === 0
        ? 'no_login'
        : !client.canApprove
          ? 'cannot_approve'
          : !email && !client.chat
            ? 'no_channel'
            : null;
    const nextAt = problem
      ? null
      : nextApprovalReminder({
          posts,
          reminders,
          lastAt: client.enabled ? client.lastAt : later(client.lastAt, client.whatsappLastAt),
          now,
          timeZone,
        });
    const text = approvalReminderText({
      brand: client.name,
      posts: posts.length > 0 ? posts : example(now),
      now: nextAt ?? now,
      timeZone,
      calendarUrl: calendarUrl(),
    });
    return {
      enabled: client.enabled,
      waiting: posts.length,
      nextAt: nextAt?.toISOString() ?? null,
      problem,
      email,
      chat: client.chat,
      last: last && {
        at: last.createdAt.toISOString(),
        emails: last.emails,
        chat: last.chat,
        status: last.status as 'pending' | 'sent' | 'failed',
      },
      timeZone,
      preview: {
        example: posts.length === 0,
        to: logins.map((login) => login.email),
        subject: text.subject,
        body: text.body,
        signInNote: logins.some((login) => !login.passwordHash) ? text.signInNote : null,
        button: text.button,
        chatSender: REMINDER_SENDER,
        chat: text.chat,
      },
    };
  },

  /** Only changes the switch. The first reminder goes out with the next hourly run it is due in. */
  async set(
    organizationId: string,
    customerId: string,
    enabled: boolean
  ): Promise<ApprovalReminderSettings> {
    const client = await loadClient({ organizationId, customerId });
    if (!client) throw new HttpError(404, 'Client not found');
    const changed = await prisma.socialCustomer.updateMany({
      where: {
        id: customerId,
        organizationId,
        deletedAt: null,
        approvalReminderEnabled: !enabled,
      },
      data: {
        approvalReminderEnabled: enabled,
        // The WhatsApp switch may have emailed the client today: the first one waits for a day.
        ...(enabled ? { approvalReminderLastAt: later(client.lastAt, client.whatsappLastAt) } : {}),
      },
    });
    if (changed.count > 0) {
      await logAudit({
        action: enabled ? 'approval_reminders.on' : 'approval_reminders.off',
        targetType: 'SocialCustomer',
        targetId: customerId,
      });
    }
    return this.get(organizationId, customerId);
  },

  /** Hourly: every client whose switch is on. Safe to run twice at once or to retry. */
  async run(at?: Date): Promise<{ sent: number }> {
    // Read again for every client: a run with many clients can go on past the last hour.
    const clock = () => at ?? new Date();
    const clients = await prisma.socialCustomer.findMany({
      where: {
        deletedAt: null,
        approvalReminderEnabled: true,
        organization: { deletedAt: null, status: { not: 'SUSPENDED' } },
      },
      select: { id: true, organizationId: true },
    });
    let sent = 0;
    for (const { id, organizationId } of clients) {
      const tenant = { organizationId, customerId: id };
      try {
        if (await remindClient(tenant, clock)) sent += 1;
      } catch (error) {
        logFailure('reminder', tenant, error);
      }
    }
    return { sent };
  },
};

function later(a: Date | null, b: Date | null): Date | null {
  if (!a || !b) return a ?? b;
  return a > b ? a : b;
}
