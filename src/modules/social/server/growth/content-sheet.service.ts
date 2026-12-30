import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { concreteCustomerIds, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  googleSheetsService,
  spreadsheetIdFromLink,
  spreadsheetUrl,
  type SheetLink,
} from '../google-sheets/google-sheets.service';
import type { GoogleSheetRow } from '../../types/google-sheets';
import type { GrowthClient } from './growth-scope';
import { localDay, shiftDay } from './growth-metrics';
import {
  clientRows,
  FORMAT_HINTS,
  otherClientsTab,
  pickValue,
  PLATFORM_HINTS,
  STATUS_HINTS,
  type SheetClaim,
} from './content-sheet-rows';

const TIME_ZONE = 'Asia/Kolkata';
const PAST_DAYS = 14;
const AHEAD_DAYS = 60;
const MAX_ROWS = 150;

export interface ContentSheetRowDto {
  date: string;
  sheetName: string;
  rowIndex: number;
  content: string;
  platform: string | null;
  format: string | null;
  status: string | null;
  /** A post for this client is already in the Calendar on this day. */
  inCalendar: boolean;
}

export interface ContentSheetDto {
  configured: boolean;
  connected: boolean;
  googleEmail: string | null;
  /** Owner/admin: may connect the agency Google login. */
  canConnect: boolean;
  link: { spreadsheetId: string; url: string; tab: string | null } | null;
  sheet: { name: string; url: string; tabs: string[]; syncedAt: string } | null;
  error: string | null;
  rows: ContentSheetRowDto[];
  /** Rows in the chosen tab(s) with no date the app could read. */
  undated: number;
  from: string;
  to: string;
  /** Brands named in the sheet, and the one that is this client's. */
  brands: string[];
  brand: string | null;
  /** New dated rows become drafts once a day. */
  autoDrafts: boolean;
}

/** Pure: sheet rows in the date window, sorted, with the Calendar check. */
export function calendarRows(
  rows: GoogleSheetRow[],
  tab: string | null,
  window: { from: string; to: string },
  postDays: Set<string>
): { rows: ContentSheetRowDto[]; undated: number } {
  const inTab = rows.filter((row) => !tab || row.sheetName === tab);
  const undated = inTab.filter((row) => !row.dateValue).length;
  const out = inTab
    .filter((row): row is GoogleSheetRow & { dateValue: string } => Boolean(row.dateValue))
    .filter((row) => row.dateValue >= window.from && row.dateValue <= window.to)
    .sort((a, b) => a.dateValue.localeCompare(b.dateValue) || a.rowIndex - b.rowIndex)
    .slice(0, MAX_ROWS)
    .map((row) => ({
      date: row.dateValue,
      sheetName: row.sheetName,
      rowIndex: row.rowIndex,
      content: row.content.slice(0, 2000),
      platform: pickValue(row.values, PLATFORM_HINTS),
      format: pickValue(row.values, FORMAT_HINTS),
      status: pickValue(row.values, STATUS_HINTS),
      inCalendar: postDays.has(row.dateValue),
    }));
  return { rows: out, undated };
}

export function linkFromRow(row: { contentSheetUrl: string | null; contentSheetTab: string | null } | null): SheetLink | null {
  const spreadsheetId = spreadsheetIdFromLink(row?.contentSheetUrl);
  return spreadsheetId ? { spreadsheetId, tab: row?.contentSheetTab || null } : null;
}

/** Every client's linked calendar sheet in the organization. */
async function linksByClient(organizationId: string): Promise<Map<string, SheetLink>> {
  const rows = await prisma.socialGrowthSettings.findMany({
    where: { organizationId, contentSheetUrl: { not: null } },
    select: { customerId: true, contentSheetUrl: true, contentSheetTab: true },
  });
  const out = new Map<string, SheetLink>();
  for (const row of rows) {
    const link = linkFromRow(row);
    if (link) out.set(row.customerId, link);
  }
  return out;
}

/**
 * Which sheets a request may use. `exclude`: sheets (or tabs) linked to clients outside the scope, always
 * hidden. `only`: when exactly one client is picked and it has a calendar sheet, just that sheet.
 * "All clients" (owner/admin, nothing picked) is not narrowed.
 */
export async function sheetScopeFor(scope: ClientScope): Promise<{ only?: SheetLink[]; exclude: SheetLink[] }> {
  if (scope.customerIds === 'all') return { exclude: [] };
  const ids = concreteCustomerIds(scope.customerIds) as string[];
  const links = await linksByClient(scope.organizationId);
  const inScope = new Set(ids);
  const ownLinks = ids.flatMap((id) => {
    const link = links.get(id);
    return link ? [link] : [];
  });
  // Other clients' links, except one that is exactly an in-scope client's own link (same sheet, same tab).
  const exclude = [...links.entries()]
    .filter(([customerId]) => !inScope.has(customerId))
    .map(([, link]) => link)
    .filter((link) => !ownLinks.some((own) => own.spreadsheetId === link.spreadsheetId && own.tab === link.tab));
  const own = ids.length === 1 ? links.get(ids[0]) : undefined;
  return own ? { only: [own], exclude } : { exclude };
}

async function postDaysFor(organizationId: string, customerId: string, from: string, to: string): Promise<Set<string>> {
  const posts = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: { gte: new Date(`${shiftDay(from, -1)}T00:00:00.000Z`), lte: new Date(`${shiftDay(to, 1)}T23:59:59.999Z`) },
    },
    select: { publishDate: true },
    take: 1000,
  });
  return new Set(posts.map((p) => localDay(p.publishDate, TIME_ZONE)));
}

interface SheetSettings {
  contentSheetUrl: string | null;
  contentSheetTab: string | null;
  contentSheetBrand: string | null;
}

/** What the organization's other clients are linked to in the same spreadsheet. */
async function otherClaims(gc: GrowthClient, spreadsheetId: string): Promise<SheetClaim[]> {
  const rows = await prisma.socialGrowthSettings.findMany({
    where: {
      organizationId: gc.organizationId,
      customerId: { not: gc.customerId },
      contentSheetUrl: { not: null },
    },
    select: {
      customerId: true,
      contentSheetUrl: true,
      contentSheetTab: true,
      contentSheetBrand: true,
    },
  });
  const linked = rows.filter((row) => linkFromRow(row)?.spreadsheetId === spreadsheetId);
  if (linked.length === 0) return [];
  const active = await prisma.socialCustomer.findMany({
    where: {
      organizationId: gc.organizationId,
      deletedAt: null,
      id: { in: linked.map((row) => row.customerId) },
    },
    select: { id: true },
  });
  const activeIds = new Set(active.map((row) => row.id));
  return linked
    .filter((row) => activeIds.has(row.customerId))
    .map((row) => ({ tab: row.contentSheetTab || null, brand: row.contentSheetBrand || null }));
}

/** A tab of `rows` that is named after another client, when neither a tab nor a brand is chosen. */
async function foreignTab(
  gc: GrowthClient,
  own: SheetClaim,
  sheet: { sheetNames: string[] },
  rows: GoogleSheetRow[]
): Promise<string | null> {
  if (own.tab || own.brand || sheet.sheetNames.length < 2) return null;
  const others = await prisma.socialCustomer.findMany({
    where: { organizationId: gc.organizationId, deletedAt: null, id: { not: gc.customerId } },
    select: { name: true },
  });
  return otherClientsTab(
    [...new Set(rows.map((row) => row.sheetName))],
    gc.customerName,
    others.map((client) => client.name)
  );
}

/** The linked sheet with only this client's rows. `problem` says why nothing can be made from it. */
export async function readClientSheet(
  gc: GrowthClient,
  settings: SheetSettings,
  link: SheetLink,
  options: { refresh?: boolean; automatic?: boolean } = {}
) {
  const sheet = await googleSheetsService.clientSpreadsheet(gc.organizationId, link.spreadsheetId, {
    force: options.refresh,
    liveWhenOld: options.automatic,
  });
  const own = { tab: link.tab, brand: settings.contentSheetBrand || null };
  const found = clientRows(sheet.rows, own, await otherClaims(gc, link.spreadsheetId));
  const tabMissing = link.tab && !sheet.sheetNames.includes(link.tab);
  let problem = tabMissing
    ? `The tab "${link.tab}" is no longer in this sheet. Pick the tab again in Setup.`
    : found.problem;
  const foreign = problem ? null : await foreignTab(gc, own, sheet, found.rows);
  if (foreign) {
    problem = `The tab "${foreign}" looks like another client's. Choose this client's tab in Setup.`;
  }
  return { ...found, sheet, problem };
}

export const contentSheetService = {
  async status(gc: GrowthClient, options: { canConnect: boolean; refresh?: boolean }): Promise<ContentSheetDto> {
    const today = localDay(new Date(), TIME_ZONE);
    const from = shiftDay(today, -PAST_DAYS);
    const to = shiftDay(today, AHEAD_DAYS);
    const [settings, connection] = await Promise.all([
      prisma.socialGrowthSettings.findFirst({
        where: { organizationId: gc.organizationId, customerId: gc.customerId },
        select: {
          contentSheetUrl: true,
          contentSheetTab: true,
          contentSheetBrand: true,
          sheetAutoDrafts: true,
        },
      }),
      prisma.socialGoogleSheetsConnection.findUnique({
        where: { organizationId: gc.organizationId },
        select: { email: true },
      }),
    ]);
    const link = linkFromRow(settings);
    const base: ContentSheetDto = {
      configured: googleSheetsService.isConfigured(),
      connected: Boolean(connection),
      googleEmail: connection?.email ?? null,
      canConnect: options.canConnect,
      link: link ? { ...link, url: settings?.contentSheetUrl ?? spreadsheetUrl(link.spreadsheetId) } : null,
      sheet: null,
      error: null,
      rows: [],
      undated: 0,
      from,
      to,
      brands: [],
      brand: settings?.contentSheetBrand ?? null,
      autoDrafts: settings?.sheetAutoDrafts ?? false,
    };
    if (!settings || !link || !connection) {
      if (settings?.contentSheetUrl && !link) base.error = 'The saved link is not a Google Sheets link.';
      return base;
    }
    try {
      const { sheet, shown, brands, problem } = await readClientSheet(gc, settings, link, options);
      const postDays = await postDaysFor(gc.organizationId, gc.customerId, from, to);
      const { rows, undated } = calendarRows(shown, link.tab, { from, to }, postDays);
      return {
        ...base,
        sheet: { name: sheet.name, url: sheet.url, tabs: sheet.sheetNames, syncedAt: sheet.syncedAt },
        error: problem,
        rows,
        undated,
        brands,
      };
    } catch (error) {
      return { ...base, error: error instanceof HttpError ? error.message : 'Could not read the sheet from Google.' };
    }
  },

  /** Spreadsheets the agency Google login can see, for the Setup picker. */
  async options(organizationId: string) {
    return googleSheetsService.listLite(organizationId);
  },

  /** Links (or clears with null) this client's content calendar sheet. Checks access when Google is connected. */
  async setLink(gc: GrowthClient, input: { link: string | null; tab: string | null }) {
    if (!input.link) {
      await prisma.socialGrowthSettings.updateMany({
        where: { organizationId: gc.organizationId, customerId: gc.customerId },
        data: { contentSheetUrl: null, contentSheetTab: null, contentSheetBrand: null, sheetAutoDrafts: false },
      });
      return;
    }
    const spreadsheetId = spreadsheetIdFromLink(input.link);
    if (!spreadsheetId) throw new HttpError(400, 'Paste a Google Sheets link (https://docs.google.com/spreadsheets/d/…).');
    const tab = input.tab?.trim() || null;
    const connection = await prisma.socialGoogleSheetsConnection.findUnique({
      where: { organizationId: gc.organizationId },
      select: { id: true },
    });
    if (connection) {
      const sheet = await googleSheetsService.clientSpreadsheet(gc.organizationId, spreadsheetId, { force: true });
      if (tab && !sheet.sheetNames.includes(tab)) throw new HttpError(400, `This sheet has no tab named "${tab}".`);
    }
    const current = await prisma.socialGrowthSettings.findFirst({
      where: { organizationId: gc.organizationId, customerId: gc.customerId },
      select: { contentSheetUrl: true },
    });
    const sameSheet = spreadsheetIdFromLink(current?.contentSheetUrl) === spreadsheetId;
    const data = {
      contentSheetUrl: spreadsheetUrl(spreadsheetId),
      contentSheetTab: tab,
      // The brand and the daily drafts were chosen for the old sheet.
      ...(sameSheet ? {} : { contentSheetBrand: null, sheetAutoDrafts: false }),
    };
    await prisma.socialGrowthSettings.upsert({
      where: { customerId: gc.customerId },
      update: data,
      create: { organizationId: gc.organizationId, customerId: gc.customerId, ...data },
    });
  },

  /** This client's brand in a sheet with several, and the daily drafts switch. */
  async setOptions(gc: GrowthClient, input: { brand?: string | null; autoDrafts?: boolean }) {
    const { count } = await prisma.socialGrowthSettings.updateMany({
      where: {
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        contentSheetUrl: { not: null },
      },
      data: {
        contentSheetBrand: input.brand === undefined ? undefined : input.brand?.trim() || null,
        sheetAutoDrafts: input.autoDrafts,
      },
    });
    if (count === 0) throw new HttpError(400, 'Link a content calendar sheet first.');
  },
};
