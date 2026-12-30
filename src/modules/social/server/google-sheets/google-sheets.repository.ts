import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { Prisma } from '@/generated/prisma/client';

export interface GoogleSheetsConnectionData {
  email: string;
  name?: string | null;
  picture?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  tokenExpiration?: Date | null;
  scopes: string;
  lastSyncedAt?: Date | null;
}

export interface GoogleSpreadsheetData {
  spreadsheetId: string;
  name: string;
  url: string;
  modifiedTime?: Date | null;
  sheetNames: string[];
  headers: string[];
  rows: Prisma.InputJsonValue;
  rowCount: number;
  syncedAt: Date;
}

export const googleSheetsRepository = {
  /**
   * Connection + spreadsheet metadata only (no `rows` JSON).
   * Ordering huge sheet caches in MySQL triggers "Out of sort memory" on small VPS DBs.
   */
  findConnection(organizationId: string) {
    return prisma.socialGoogleSheetsConnection.findUnique({
      where: { organizationId },
      include: {
        spreadsheets: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            connectionId: true,
            spreadsheetId: true,
            name: true,
            url: true,
            modifiedTime: true,
            sheetNames: true,
            headers: true,
            rowCount: true,
            syncedAt: true,
          },
        },
      },
    });
  },

  findConnectionOnly(organizationId: string) {
    return prisma.socialGoogleSheetsConnection.findUnique({
      where: { organizationId },
    });
  },

  upsertConnection(organizationId: string, data: GoogleSheetsConnectionData) {
    return prisma.socialGoogleSheetsConnection.upsert({
      where: { organizationId },
      create: { organizationId, ...data },
      update: { ...data },
    });
  },

  updateTokens(
    organizationId: string,
    tokens: {
      accessToken: string;
      refreshToken?: string | null;
      tokenExpiration?: Date | null;
    }
  ) {
    return prisma.socialGoogleSheetsConnection.update({
      where: { organizationId },
      data: tokens,
    });
  },

  setLastSyncedAt(organizationId: string, lastSyncedAt: Date) {
    return prisma.socialGoogleSheetsConnection.update({
      where: { organizationId },
      data: { lastSyncedAt },
    });
  },

  deleteConnection(organizationId: string) {
    return prisma.socialGoogleSheetsConnection.deleteMany({
      where: { organizationId },
    });
  },

  /** What the sync needs to see which files changed, without their rows. */
  listForSync(connectionId: string) {
    return prisma.socialGoogleSpreadsheet.findMany({
      where: { connectionId },
      select: {
        spreadsheetId: true,
        name: true,
        modifiedTime: true,
        sheetNames: true,
        syncedAt: true,
      },
    });
  },

  /** The links of the sheets that are the calendar of a client. */
  async calendarSheetUrls(organizationId: string) {
    const rows = await prisma.socialGrowthSettings.findMany({
      where: { organizationId, contentSheetUrl: { not: null } },
      select: { contentSheetUrl: true },
    });
    return rows.map((row) => row.contentSheetUrl);
  },

  /** `unchanged` and `failed` (spreadsheet ids) keep their saved rows; every other old copy goes. */
  async replaceSpreadsheets(
    connectionId: string,
    items: GoogleSpreadsheetData[],
    kept: { unchanged: string[]; failed: string[]; syncedAt: Date }
  ) {
    await prisma.$transaction(async (tx) => {
      await tx.socialGoogleSpreadsheet.deleteMany({
        where: { connectionId, spreadsheetId: { notIn: [...kept.unchanged, ...kept.failed] } },
      });
      if (kept.unchanged.length > 0) {
        await tx.socialGoogleSpreadsheet.updateMany({
          where: {
            connectionId,
            spreadsheetId: { in: kept.unchanged },
            syncedAt: { lt: kept.syncedAt },
          },
          data: { syncedAt: kept.syncedAt },
        });
      }
      if (items.length === 0) return;
      await tx.socialGoogleSpreadsheet.createMany({
        data: items.map((item) => ({
          connectionId,
          spreadsheetId: item.spreadsheetId,
          name: item.name,
          url: item.url,
          modifiedTime: item.modifiedTime ?? null,
          sheetNames: item.sheetNames,
          headers: item.headers,
          rows: item.rows,
          rowCount: item.rowCount,
          syncedAt: item.syncedAt,
        })),
      });
    });
  },

  /** Picker list: names and tabs only, no row data. */
  listSpreadsheetsLite(organizationId: string) {
    return prisma.socialGoogleSpreadsheet.findMany({
      where: { connection: { organizationId } },
      orderBy: { name: 'asc' },
      select: { spreadsheetId: true, name: true, url: true, sheetNames: true, rowCount: true },
    });
  },

  findBySpreadsheetId(connectionId: string, spreadsheetId: string) {
    return prisma.socialGoogleSpreadsheet.findUnique({
      where: { connectionId_spreadsheetId: { connectionId, spreadsheetId } },
    });
  },

  upsertSpreadsheet(connectionId: string, item: GoogleSpreadsheetData) {
    const data = {
      name: item.name,
      url: item.url,
      modifiedTime: item.modifiedTime ?? null,
      sheetNames: item.sheetNames,
      headers: item.headers,
      rows: item.rows,
      rowCount: item.rowCount,
      syncedAt: item.syncedAt,
    };
    return prisma.socialGoogleSpreadsheet.upsert({
      where: { connectionId_spreadsheetId: { connectionId, spreadsheetId: item.spreadsheetId } },
      create: { connectionId, spreadsheetId: item.spreadsheetId, ...data },
      update: data,
    });
  },

  findSpreadsheet(organizationId: string, id: string) {
    return prisma.socialGoogleSpreadsheet.findFirst({
      where: {
        id,
        connection: { organizationId },
      },
    });
  },
};
