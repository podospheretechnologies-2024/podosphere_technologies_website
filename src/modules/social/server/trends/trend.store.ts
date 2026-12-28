import 'server-only';
import { createHash } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import {
  TREND_LINK_MAX_LENGTH,
  TREND_NOTE_MAX_LENGTH,
  TREND_TITLE_MAX_LENGTH,
  type TrendKind,
  type TrendOrigin,
  type TrendRegion,
} from '../../config/trends';
import { shorten } from '../ai/weekly-plan.learning';

const SHORT_TEXT_LENGTH = 191;
const SOURCE_NOTE_LENGTH = 300;
/** Clocks differ a little; a date further ahead is a mistake of the source. */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** Who sees the item: one client, or with null every client of the workspace. */
export interface TrendOwner {
  organizationId: string;
  customerId: string | null;
}

export interface NewTrend {
  title: string;
  link: string;
  sourceName: string;
  excerpt?: string | null;
  kind?: TrendKind;
  region: TrendRegion;
  /** Null when the source gives none. */
  date: Date | null;
  multiple?: number | null;
  detail?: string | null;
  createdById?: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Only http(s), so that it can be shown as a link. */
export function cleanLink(link: string): string | null {
  const text = link.trim();
  if (!URL.canParse(text) || text.length > TREND_LINK_MAX_LENGTH) return null;
  const url = new URL(text);
  const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
  return isWeb && !url.username && !url.password ? url.toString() : null;
}

/** The same page with other tracking behind it is the same link. */
function linkKey(link: string): string {
  const url = new URL(link);
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|igsh$|igshid$)/i.test(name)) url.searchParams.delete(name);
  }
  return url.toString().replace(/\/(?=$|\?)/, '');
}

export function dedupeKey(
  owner: TrendOwner,
  origin: TrendOrigin,
  refId: string | null,
  link: string
): string {
  return sha256(
    [owner.organizationId, owner.customerId ?? '', origin, refId ?? '', linkKey(link)].join('\n')
  );
}

export function feedSourceKey(organizationId: string, url: string): string {
  return `FEED:${organizationId}:${sha256(url)}`;
}
export const googleSourceKey = (organizationId: string) => `GOOGLE:${organizationId}`;
export const competitorSourceKey = (competitorId: string) => `COMPETITOR:${competitorId}`;
export const ownPostsSourceKey = (customerId: string) => `OWN_POST:${customerId}`;

/** Adds or refreshes items and returns their keys. Items without a usable link are left out. */
export async function saveTrends(
  owner: TrendOwner,
  origin: TrendOrigin,
  refId: string | null,
  trends: readonly NewTrend[],
  now: Date
): Promise<string[]> {
  const keys: string[] = [];
  for (const trend of trends) {
    const link = cleanLink(trend.link);
    const title = shorten(trend.title, TREND_TITLE_MAX_LENGTH);
    if (!link || !title) continue;
    const isFuture = trend.date && trend.date.getTime() > now.getTime() + FUTURE_TOLERANCE_MS;
    const date = isFuture ? null : trend.date;
    const data = {
      title,
      link,
      sourceName: shorten(trend.sourceName, SHORT_TEXT_LENGTH),
      excerpt: trend.excerpt ? shorten(trend.excerpt, TREND_NOTE_MAX_LENGTH) || null : null,
      kind: trend.kind ?? ('TOPIC' as const),
      region: trend.region,
      multiple: trend.multiple ?? null,
      detail: trend.detail ? shorten(trend.detail, SHORT_TEXT_LENGTH) : null,
    };
    const key = dedupeKey(owner, origin, refId, link);
    await prisma.socialTrendItem.upsert({
      where: { dedupeKey: key },
      // Without a date the day of the first read stays, or the item would never get old.
      update: { ...data, ...(date ? { itemDate: date, dateKnown: true } : {}) },
      create: {
        ...data,
        organizationId: owner.organizationId,
        customerId: owner.customerId,
        origin,
        refId,
        dedupeKey: key,
        itemDate: date ?? now,
        dateKnown: date !== null,
        createdById: trend.createdById ?? null,
      },
    });
    keys.push(key);
  }
  return keys;
}

export interface SourceState {
  owner: TrendOwner;
  origin: TrendOrigin;
  sourceKey: string;
  name: string;
  region?: TrendRegion;
}

export interface ReadResult {
  ok: boolean;
  /** How new the data is. When left out: the time of the read, if it went well. */
  asOf?: Date;
  note?: string | null;
}

/** How a read went, as columns. A failed read leaves the date of the last good one. */
export function readState(result: ReadResult, now: Date) {
  const lastOkAt = result.asOf ?? (result.ok ? now : null);
  return {
    status: result.ok ? ('OK' as const) : ('FAILED' as const),
    lastReadAt: now,
    note: result.note ? shorten(result.note, SOURCE_NOTE_LENGTH) : null,
    ...(lastOkAt ? { lastOkAt } : {}),
  };
}

/** Notes how the read of a source went, for "last read ..." on the page. */
export async function saveSourceState(
  source: SourceState,
  result: ReadResult,
  now: Date
): Promise<void> {
  const state = readState(result, now);
  const name = shorten(source.name, SHORT_TEXT_LENGTH);
  await prisma.socialTrendSource.upsert({
    where: { sourceKey: source.sourceKey },
    // A competitor can move to another client; its row goes along.
    update: { ...state, name, customerId: source.owner.customerId },
    create: {
      organizationId: source.owner.organizationId,
      customerId: source.owner.customerId,
      origin: source.origin,
      sourceKey: source.sourceKey,
      name,
      region: source.region ?? 'UNKNOWN',
      ...state,
    },
  });
}

/** For the screen: our own messages as they are, anything else without its details. */
export function readFailure(error: unknown): string {
  return error instanceof HttpError ? error.message : 'It could not be read';
}
