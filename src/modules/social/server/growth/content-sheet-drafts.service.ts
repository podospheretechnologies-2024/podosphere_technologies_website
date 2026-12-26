import 'server-only';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { addLocalDays, fromLocal, localDayKey, type LocalDate } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import type { GoogleSheetRow } from '../../types/google-sheets';
import { POST_CONTENT_MAX_LENGTH } from '../../config/posts';
import { TAG_DEFAULT_COLOR } from '../../config/settings';
import { postingMinute, type BestHour } from '../ai/weekly-plan.schedule';
import { analyticsService } from '../analytics/analytics.service';
import { notificationService } from '../notifications/notification.service';
import { postService } from '../posts/post.service';
import { tagRepository } from '../tags/tag.repository';
import { linkFromRow, readClientSheet } from './content-sheet.service';
import {
  draftBrief,
  draftText,
  isClosed,
  rowChannels,
  rowKey,
  rowMinute,
} from './content-sheet-rows';
import { localDay, shiftDay } from './growth-metrics';
import { workerScope, type GrowthClient } from './growth-scope';

const SHEET_TIME_ZONE = 'Asia/Kolkata';
const AHEAD_DAYS = 30;
const MAX_DRAFTS = 30;
const SHEET_TAG = 'Content sheet';
/** Gap between two drafts of one run that would land on the same channel at the same time. */
const SAME_SLOT_GAP_MINUTES = 120;
const DAY_MINUTES = 24 * 60;
/** A claim without a post after this long was left by a run that stopped halfway. */
const CLAIM_STALE_MS = 15 * 60 * 1000;

const ALREADY_MADE = 'Already made from this sheet';

export interface SheetDraftsResult {
  created: number;
  skipped: { date: string; reason: string }[];
  /** Why the whole sheet was left alone, e.g. no brand chosen. */
  message: string | null;
}

type Channel = { id: string; name: string; providerIdentifier: string };
type DatedRow = GoogleSheetRow & { dateValue: string };

interface PlannedDraft {
  date: string;
  day: LocalDate;
  key: string;
  text: string;
  brief: string | null;
  minute: number | null;
  channels: Channel[];
}

/** The calendar day, or null for one that does not exist (31 Feb). */
function realDay(date: string): LocalDate | null {
  const [year, month, day] = date.split('-').map(Number);
  const local = { year, month, day };
  return localDayKey(addLocalDays(local, 0)) === date ? local : null;
}

function planRow(row: DatedRow, channels: Channel[]): PlannedDraft | { problem: string } {
  const day = realDay(row.dateValue);
  if (!day) return { problem: 'This date does not exist' };
  if (isClosed(row.values)) return { problem: 'Marked as finished or on hold in the sheet' };
  const content = draftText(row.values);
  if ('problem' in content) return content;
  if (content.text.length > POST_CONTENT_MAX_LENGTH) return { problem: 'The caption is too long' };
  const target = rowChannels(row.values, channels);
  if ('problem' in target) return target;
  return {
    date: row.dateValue,
    day,
    key: rowKey(row, content.text),
    text: content.text,
    brief: draftBrief(row.values),
    minute: rowMinute(row.values),
    channels: target.channels,
  };
}

/** How many of the drafts one run makes. A day is not split: its second half would look taken later. */
function runSize(drafts: PlannedDraft[]): number {
  if (drafts.length <= MAX_DRAFTS) return drafts.length;
  let size = MAX_DRAFTS;
  while (size > 0 && drafts[size - 1].date === drafts[size].date) size -= 1;
  return size || MAX_DRAFTS;
}

/** What the channels already have: days as "YYYY-MM-DD channelId", captions as "channelId caption". */
async function loadTaken(
  gc: GrowthClient,
  channels: Channel[],
  window: { from: string; to: string },
  timeZone: string
): Promise<{ days: Set<string>; captions: Set<string> }> {
  const posts = await prisma.socialPost.findMany({
    where: {
      organizationId: gc.organizationId,
      customerId: gc.customerId,
      integrationId: { in: channels.map((channel) => channel.id) },
      deletedAt: null,
      parentPostId: null,
      publishDate: {
        gte: new Date(`${shiftDay(window.from, -1)}T00:00:00.000Z`),
        lte: new Date(`${shiftDay(window.to, 1)}T23:59:59.999Z`),
      },
    },
    select: { publishDate: true, integrationId: true, content: true },
  });
  return {
    days: new Set(
      posts.map((post) => `${localDay(post.publishDate, timeZone)} ${post.integrationId}`)
    ),
    captions: new Set(posts.map((post) => `${post.integrationId} ${post.content}`)),
  };
}

/** Takes the row for this run. False when it was drafted before or another run has it now. */
async function claimRow(gc: GrowthClient, spreadsheetId: string, key: string): Promise<boolean> {
  const row = { customerId: gc.customerId, spreadsheetId, rowKey: key };
  try {
    await prisma.socialSheetDraft.create({ data: { organizationId: gc.organizationId, ...row } });
    return true;
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== 'P2002') throw error;
  }
  const { count } = await prisma.socialSheetDraft.updateMany({
    where: { ...row, group: null, createdAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } },
    data: { createdAt: new Date() },
  });
  return count === 1;
}

async function ensureSheetTag(gc: GrowthClient): Promise<string> {
  const { organizationId, customerId } = gc;
  const existing = await tagRepository.findByName(organizationId, customerId, SHEET_TAG);
  if (existing) return existing.id;
  const tag = { name: SHEET_TAG, color: TAG_DEFAULT_COLOR };
  return (await tagRepository.create(organizationId, customerId, tag)).id;
}

/** Picks publish times for one run: the sheet's time, else the channel's best hour, else 11:00. */
function slotPicker(gc: GrowthClient, timeZone: string) {
  const bestHours = new Map<string, BestHour[]>();
  const used = new Set<string>();

  async function hoursOf(channelId: string): Promise<BestHour[]> {
    const known = bestHours.get(channelId);
    if (known) return known;
    let hours: BestHour[] = [];
    try {
      const query = { integrationId: channelId, timeZone };
      hours = (await analyticsService.bestTimes(gc.organizationId, query, [gc.customerId]))
        .suggested;
    } catch (error) {
      console.error(`[content-sheet] best times failed for channel ${channelId}`, error);
    }
    bestHours.set(channelId, hours);
    return hours;
  }

  async function defaultMinute(draft: PlannedDraft): Promise<number> {
    let hours: BestHour[] = [];
    for (const channel of draft.channels) {
      hours = await hoursOf(channel.id);
      if (hours.length > 0) break;
    }
    const { year, month, day } = draft.day;
    const start = postingMinute(new Date(Date.UTC(year, month - 1, day)).getUTCDay(), hours);
    const isFree = (minute: number) =>
      draft.channels.every((channel) => !used.has(`${channel.id} ${draft.date} ${minute}`));
    // Later the same day first, then earlier; never over midnight into another day.
    for (let minute = start; minute < DAY_MINUTES; minute += SAME_SLOT_GAP_MINUTES) {
      if (isFree(minute)) return minute;
    }
    for (let minute = start; minute >= 0; minute -= SAME_SLOT_GAP_MINUTES) {
      if (isFree(minute)) return minute;
    }
    return start;
  }

  return async (draft: PlannedDraft): Promise<Date> => {
    const minute = draft.minute ?? (await defaultMinute(draft));
    for (const channel of draft.channels) used.add(`${channel.id} ${draft.date} ${minute}`);
    return fromLocal(draft.day, minute, timeZone);
  };
}

/** One post group in internal review. A failure leaves neither a post nor a claim behind. */
async function createDraft(
  gc: GrowthClient,
  spreadsheetId: string,
  draft: PlannedDraft,
  options: { date: Date; tagId: string; automatic: boolean }
): Promise<void> {
  const scope = workerScope(gc.organizationId, gc.customerId);
  const claim = { customerId: gc.customerId, spreadsheetId, rowKey: draft.key };
  let group: string | null = null;
  try {
    ({ group } = await postService.create(
      scope,
      {
        type: 'draft',
        date: options.date.toISOString(),
        tagIds: [options.tagId],
        posts: draft.channels.map((channel) => ({
          integrationId: channel.id,
          values: [{ content: draft.text, mediaIds: [], delay: 0 }],
        })),
      },
      options.automatic ? 'AUTOPOST' : 'WEB'
    ));
    await prisma.socialPost.updateMany({
      where: {
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        group,
        deletedAt: null,
      },
      // `description` is never published; it keeps the brief for whoever makes the media.
      data: { approvalStep: 'INTERNAL', description: draft.brief },
    });
    await prisma.socialSheetDraft.updateMany({ where: claim, data: { group } });
  } catch (error) {
    const cleanUpFailed = (reason: unknown) =>
      console.error('[content-sheet] could not undo a failed draft', reason);
    if (group) await postService.remove(scope, group).catch(cleanUpFailed);
    await prisma.socialSheetDraft.deleteMany({ where: claim }).catch(cleanUpFailed);
    throw error;
  }
}

export const contentSheetDraftsService = {
  /**
   * Turns this client's dated sheet rows, from tomorrow up to 30 days ahead, into Calendar drafts at
   * internal review. Never schedules, publishes or sends anything, and never drafts a row twice.
   */
  async run(
    gc: GrowthClient,
    options: { refresh?: boolean; automatic?: boolean } = {}
  ): Promise<SheetDraftsResult> {
    const { organizationId, customerId } = gc;
    const [settings, organization] = await Promise.all([
      prisma.socialGrowthSettings.findFirst({
        where: { organizationId, customerId },
        select: { contentSheetUrl: true, contentSheetTab: true, contentSheetBrand: true },
      }),
      prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
    ]);
    const link = linkFromRow(settings);
    if (!settings || !link)
      throw new HttpError(400, 'Link a content calendar sheet in Setup first.');

    const { rows, problem } = await readClientSheet(gc, settings, link, options);
    if (problem) return { created: 0, skipped: [], message: problem };

    const timeZone = resolveTimeZone(organization?.timeZone);
    const today = localDay(new Date(), SHEET_TIME_ZONE);
    const window = { from: shiftDay(today, 1), to: shiftDay(today, AHEAD_DAYS) };
    const dated = rows
      .filter((row): row is DatedRow => Boolean(row.dateValue))
      .filter((row) => row.dateValue >= window.from && row.dateValue <= window.to)
      .sort((a, b) => a.dateValue.localeCompare(b.dateValue) || a.rowIndex - b.rowIndex);
    if (dated.length === 0) return { created: 0, skipped: [], message: null };

    const channels = await prisma.socialIntegration.findMany({
      where: {
        organizationId,
        customerId,
        deletedAt: null,
        disabled: false,
        inBetweenSteps: false,
      },
      select: { id: true, name: true, providerIdentifier: true },
      orderBy: { createdAt: 'asc' },
    });

    const skipped: SheetDraftsResult['skipped'] = [];
    const planned: PlannedDraft[] = [];
    for (const row of dated) {
      const draft = planRow(row, channels);
      if ('problem' in draft) skipped.push({ date: row.dateValue, reason: draft.problem });
      else planned.push(draft);
    }

    const [made, taken] = await Promise.all([
      prisma.socialSheetDraft.findMany({
        where: {
          organizationId,
          customerId,
          spreadsheetId: link.spreadsheetId,
          rowKey: { in: planned.map((draft) => draft.key) },
          group: { not: null },
        },
        select: { rowKey: true },
      }),
      loadTaken(gc, channels, window, timeZone),
    ]);
    const seen = new Set(made.map((row) => row.rowKey));

    const open = planned.flatMap((draft) => {
      const free = draft.channels.filter(
        (channel) => !taken.days.has(`${draft.date} ${channel.id}`)
      );
      // The row got another date after it was drafted: a second draft could be published as well.
      const unused = free.filter((channel) => !taken.captions.has(`${channel.id} ${draft.text}`));
      if (seen.has(draft.key)) skipped.push({ date: draft.date, reason: ALREADY_MADE });
      else if (free.length === 0)
        skipped.push({ date: draft.date, reason: 'Already has a post that day' });
      else if (unused.length === 0)
        skipped.push({ date: draft.date, reason: 'This caption is already in the Calendar' });
      else {
        seen.add(draft.key); // The same row twice in the sheet.
        return [{ ...draft, channels: unused }];
      }
      return [];
    });

    const size = runSize(open);
    for (const draft of open.slice(size)) {
      const reason = `Over the limit of ${MAX_DRAFTS} at a time, left for the next run`;
      skipped.push({ date: draft.date, reason });
    }

    let created = 0;
    let tagId: string | null = null;
    const pickSlot = slotPicker(gc, timeZone);
    for (const draft of open.slice(0, size)) {
      // One bad row must not stop the others.
      try {
        tagId ??= await ensureSheetTag(gc);
        const date = await pickSlot(draft);
        if (!(await claimRow(gc, link.spreadsheetId, draft.key))) {
          skipped.push({ date: draft.date, reason: ALREADY_MADE });
          continue;
        }
        await createDraft(gc, link.spreadsheetId, draft, {
          date,
          tagId,
          automatic: options.automatic ?? false,
        });
        created += 1;
      } catch (error) {
        console.error(`[content-sheet] could not make a draft for client ${customerId}`, error);
        const reason = error instanceof HttpError ? error.message : 'Could not make this draft';
        skipped.push({ date: draft.date, reason });
      }
    }

    skipped.sort((a, b) => a.date.localeCompare(b.date));
    return { created, skipped, message: null };
  },

  /** Worker, once a day: every client with the switch on. One client's failure does not stop the rest. */
  async runDaily(): Promise<{ clients: number; created: number }> {
    const linked = await prisma.socialGrowthSettings.findMany({
      where: { sheetAutoDrafts: true, contentSheetUrl: { not: null } },
      select: { organizationId: true, customerId: true, contentSheetUrl: true },
    });
    const customers = await prisma.socialCustomer.findMany({
      where: { id: { in: linked.map((row) => row.customerId) }, deletedAt: null },
      select: { id: true, organizationId: true, name: true },
    });
    const customerById = new Map(customers.map((customer) => [customer.id, customer]));
    /** Clients can share a master sheet: Google is asked for it once. */
    const refreshed = new Set<string>();
    let clients = 0;
    let created = 0;

    for (const { organizationId, customerId, contentSheetUrl } of linked) {
      const customer = customerById.get(customerId);
      if (!customer || customer.organizationId !== organizationId) continue;
      clients += 1;
      const sheet = `${organizationId} ${contentSheetUrl}`;
      try {
        const result = await this.run(
          {
            scope: workerScope(organizationId, customerId),
            organizationId,
            customerId,
            customerName: customer.name,
          },
          { refresh: !refreshed.has(sheet), automatic: true }
        );
        refreshed.add(sheet);
        created += result.created;
        if (result.message) console.warn(`[content-sheet] ${customer.name}: ${result.message}`);
        if (result.created > 0) {
          await notificationService.sheetDraftsReady(organizationId, customer.name, result.created);
        }
      } catch (error) {
        console.error(`[content-sheet] daily drafts failed for ${customer.name}`, error);
      }
    }
    return { clients, created };
  },
};
