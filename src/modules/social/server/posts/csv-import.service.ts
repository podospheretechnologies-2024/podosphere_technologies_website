import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SocialIntegration } from '@/generated/prisma/client';
import { addLocalDays, fromLocal, localDayKey } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import type { ClientScope } from '@/shared/server/client-scope';
import { organizationScope } from '@/shared/server/client-scope';
import { logAudit } from '@/shared/server/audit.service';
import { baseProvider } from '../../config/channel-traits';
import {
  CSV_BRIEF_HEADER_HINTS,
  CSV_BRIEF_HEADER_PATTERN,
  CSV_BRIEF_MAX_LENGTH,
  CSV_CHANNEL_HEADER_HINTS,
  CSV_DATE_HEADER_HINTS,
  CSV_IMPORT_MAX_ROWS,
  CSV_LINK_HEADER_PATTERN,
  CSV_MEDIA_HEADER_HINTS,
  CSV_TEXT_HEADER_HINTS,
  CSV_TIME_HEADER_HINTS,
  type CsvImportMode,
} from '../../config/csv-import';
import { HOLD_MESSAGE, isOnHold } from '../../config/hold';
import { POST_CONTENT_MAX_LENGTH, POST_MAX_MEDIA } from '../../config/posts';
import { publishProblem } from '../../config/publish-rules';
import type {
  CsvImportCreateResponse,
  CsvImportPreviewResponse,
  CsvImportRowPreview,
} from '../../types/csv-import';
import type { PostMedia } from '../../types/post';
import {
  alertClient,
  approvingClientOf,
  assertActiveLogin,
  findApprovingClients,
  type ApprovingClient,
} from '../approvals/client-approval';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { integrationRepository } from '../integrations/integration.repository';
import { mediaService } from '../media/media.service';
import { publishQueue } from '../publishing/publish.queue';
import { postRepository, type CreateGroupData } from './post.repository';
import type { CsvImportCreateBody, CsvImportPreviewBody } from './csv-import.schema';

// Small tolerance so a post scheduled for "right now" is not rejected by clock drift.
const PAST_DATE_TOLERANCE_MS = 60 * 1000;

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .replace(/^media urls?$/, 'media url');
}

function isBriefHeader(header: string): boolean {
  const name = normalizeHeader(header);
  return CSV_BRIEF_HEADER_PATTERN.test(name) && !CSV_LINK_HEADER_PATTERN.test(name);
}

function pickHeaderIndex(headers: string[], hints: readonly string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const hint of hints) {
    const exact = normalized.findIndex((h) => h === hint);
    if (exact >= 0) return exact;
  }
  for (const hint of hints) {
    const partial = normalized.findIndex((h) => h.includes(hint));
    if (partial >= 0) return partial;
  }
  return -1;
}

/** RFC 4180-ish CSV parse: commas, quotes, CRLF; strips a leading BOM. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (ch === '\r') {
      continue;
    }
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

function parseFlexibleDate(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  if (/^\d+(\.\d+)?$/.test(value)) {
    const serial = Number(value);
    if (serial > 20000 && serial < 80000) {
      const utc = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
      return new Date(utc).toISOString().slice(0, 10);
    }
  }

  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const dmy = value.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // "5 Jan 2027" is read in the server's own time zone, so the day is taken from that zone too.
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return localDayKey({
      year: parsed.getFullYear(),
      month: parsed.getMonth() + 1,
      day: parsed.getDate(),
    });
  }
  return null;
}

/** Returns minutes since midnight, or null. */
function parseFlexibleTime(raw: string): number | null {
  const value = raw.trim();
  if (!value) return null;

  if (/^0?\.\d+$/.test(value) || (/^\d+(\.\d+)?$/.test(value) && Number(value) < 1)) {
    const fraction = Number(value);
    if (fraction >= 0 && fraction < 1) {
      return Math.round(fraction * 24 * 60) % (24 * 60);
    }
  }

  const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[4]?.toLowerCase();
  if (minutes > 59 || hours > 23) return null;

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'pm' && hours < 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  }

  if (hours > 23) return null;
  return hours * 60 + minutes;
}

function formatTimeMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The instant of a date and time in `timeZone`, or null for a day that does not exist (31 Feb). */
function zonedDateTimeToUtc(date: string, minuteOfDay: number, timeZone: string): Date | null {
  const [year, month, day] = date.split('-').map(Number);
  const local = { year, month, day };
  return localDayKey(addLocalDays(local, 0)) === date
    ? fromLocal(local, minuteOfDay, timeZone)
    : null;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0') return true;
  if (host === '::1' || host === '::') return true;
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function resolveChannelToken(
  token: string,
  integrations: SocialIntegration[]
): { id: string; name: string } | { error: string } {
  const raw = token.trim();
  if (!raw) return { error: 'Empty channel' };

  const byId = integrations.find((i) => i.id === raw);
  if (byId) return { id: byId.id, name: byId.name };

  const needle = raw.replace(/^@/, '').toLowerCase();

  const byName = integrations.filter((i) => i.name.toLowerCase() === needle);
  if (byName.length === 1) return { id: byName[0].id, name: byName[0].name };
  if (byName.length > 1) {
    return { error: `Channel "${raw}" matches multiple accounts; use the channel id` };
  }

  const byUsername = integrations.filter(
    (i) => (i.username ?? '').replace(/^@/, '').toLowerCase() === needle
  );
  if (byUsername.length === 1) return { id: byUsername[0].id, name: byUsername[0].name };
  if (byUsername.length > 1) {
    return { error: `Username "${raw}" matches multiple accounts; use the channel id` };
  }

  // "LinkedIn Page" is linkedin-page. A platform name alone means the personal profile when there is
  // one, as it always did, and the page when that is all there is.
  const provider = needle.replace(/[\s_]+/g, '-');
  const exact = integrations.filter((i) => i.providerIdentifier.toLowerCase() === provider);
  const byProvider =
    exact.length > 0
      ? exact
      : integrations.filter((i) => baseProvider(i.providerIdentifier) === provider);
  if (byProvider.length === 1) return { id: byProvider[0].id, name: byProvider[0].name };
  if (byProvider.length > 1) {
    return {
      error: `Provider "${raw}" matches ${byProvider.length} channels; use a channel name or id`,
    };
  }

  return { error: `Unknown channel "${raw}"` };
}

function assertChannelsInScope(
  scope: ClientScope,
  integrations: { id: string; customerId: string | null }[]
) {
  if (scope.customerIds === 'all') return;
  for (const integration of integrations) {
    if (!integration.customerId || !scope.customerIds.includes(integration.customerId)) {
      throw new HttpError(404, 'Not found');
    }
  }
}

async function queueForPublishing(organizationId: string, group: string) {
  const rows = await postRepository.findGroup(organizationScope(organizationId), group);
  const jobs = rows
    .filter((row) => !row.parentPostId && row.state === 'QUEUE')
    .map((row) => ({ postId: row.id, publishDate: row.publishDate, runAt: row.publishDate }));

  try {
    await publishQueue.schedule(jobs);
  } catch (error) {
    console.error(`[social] could not queue csv import group ${group}`, error);
  }
}

/** What has to happen before this row can be published. Shown on a draft, never blocks it. */
function draftWarnings(
  channels: SocialIntegration[],
  content: string,
  mediaUrls: string[]
): string[] {
  const all = channels.flatMap((channel) => {
    const warnings: string[] = [];
    if (channel.disabled) warnings.push(`${channel.name} is disabled`);
    else if (channel.refreshNeeded) warnings.push(`${channel.name} must be reconnected`);
    const problem =
      mediaUrls.length === 0 && publishProblem(channel.providerIdentifier, { content, media: [] });
    if (problem) warnings.push(`${channel.name}: ${problem}`);
    return warnings;
  });
  return [...new Set(all)];
}

function buildPreviewRows(
  table: string[][],
  integrations: SocialIntegration[],
  timeZone: string,
  mode: CsvImportMode
): Omit<CsvImportPreviewResponse, 'timeZone' | 'mode'> {
  if (table.length === 0) {
    throw new HttpError(400, 'CSV has no rows');
  }

  const headers = table[0].map((h) => h.trim());
  // Blanked out rather than removed, so the indexes keep pointing at the real columns.
  const briefHeaders = headers.map((header) => (isBriefHeader(header) ? header : ''));
  const otherHeaders = headers.map((header) => (isBriefHeader(header) ? '' : header));
  const briefIdx = pickHeaderIndex(briefHeaders, CSV_BRIEF_HEADER_HINTS);
  const dateIdx = pickHeaderIndex(otherHeaders, CSV_DATE_HEADER_HINTS);
  const timeIdx = pickHeaderIndex(otherHeaders, CSV_TIME_HEADER_HINTS);
  const channelIdx = pickHeaderIndex(otherHeaders, CSV_CHANNEL_HEADER_HINTS);
  const textIdx = pickHeaderIndex(otherHeaders, CSV_TEXT_HEADER_HINTS);
  const mediaIdx = pickHeaderIndex(otherHeaders, CSV_MEDIA_HEADER_HINTS);

  if (dateIdx < 0) {
    throw new HttpError(400, 'CSV needs a date column (e.g. date, schedule, publish date)');
  }
  if (channelIdx < 0) {
    throw new HttpError(400, 'CSV needs a channels column (e.g. channels, platform, account)');
  }
  if (textIdx < 0) {
    throw new HttpError(400, 'CSV needs a text column (e.g. text, caption, content)');
  }

  const dataRows = table.slice(1);
  if (dataRows.length === 0) {
    throw new HttpError(400, 'CSV has a header but no data rows');
  }
  if (dataRows.length > CSV_IMPORT_MAX_ROWS) {
    throw new HttpError(400, `CSV has too many rows (max ${CSV_IMPORT_MAX_ROWS})`);
  }

  const rows: CsvImportRowPreview[] = dataRows.map((cells, index) => {
    const rowIndex = index + 2;
    const errors: string[] = [];
    const dateRaw = cells[dateIdx] ?? '';
    const timeRaw = timeIdx >= 0 ? (cells[timeIdx] ?? '') : '09:00';
    const channelRaw = cells[channelIdx] ?? '';
    const text = (cells[textIdx] ?? '').trim();
    const mediaRaw = mediaIdx >= 0 ? (cells[mediaIdx] ?? '') : '';
    const brief = (briefIdx >= 0 ? (cells[briefIdx] ?? '') : '').trim() || null;

    const date = parseFlexibleDate(dateRaw);
    if (!date) errors.push('Invalid or missing date');

    const timeMinutes = parseFlexibleTime(timeRaw || '09:00');
    if (timeMinutes == null) errors.push('Invalid time (use HH:mm)');

    const channelTokens = splitList(channelRaw);
    if (channelTokens.length === 0) errors.push('At least one channel is required');

    const channelIds: string[] = [];
    const channelNames: string[] = [];
    for (const token of channelTokens) {
      const resolved = resolveChannelToken(token, integrations);
      if ('error' in resolved) {
        errors.push(resolved.error);
      } else if (channelIds.includes(resolved.id)) {
        errors.push(`Duplicate channel "${token}"`);
      } else {
        channelIds.push(resolved.id);
        channelNames.push(resolved.name);
      }
    }

    const mediaUrls = splitList(mediaRaw);

    // The files are only downloaded on import, so here just the platforms that need one count.
    const channels = integrations.filter((item) => channelIds.includes(item.id));
    const warnings = mode === 'draft' ? draftWarnings(channels, text, mediaUrls) : [];
    if (mode === 'schedule' && mediaUrls.length === 0) {
      for (const channel of channels) {
        const problem = publishProblem(channel.providerIdentifier, { content: text, media: [] });
        if (problem) errors.push(`${channel.name}: ${problem}`);
      }
    }

    if (mode === 'schedule' && isOnHold(text)) errors.push(HOLD_MESSAGE);

    if (!text) errors.push('Text is required');
    else if (text.length > POST_CONTENT_MAX_LENGTH) {
      errors.push(`Text is too long (max ${POST_CONTENT_MAX_LENGTH})`);
    }

    if (brief && brief.length > CSV_BRIEF_MAX_LENGTH) {
      errors.push(`Brief is too long (max ${CSV_BRIEF_MAX_LENGTH})`);
    }

    if (mediaUrls.length > POST_MAX_MEDIA) {
      errors.push(`Too many media URLs (max ${POST_MAX_MEDIA})`);
    }
    for (const url of mediaUrls) {
      if (!isHttpUrl(url)) {
        errors.push(`Invalid media URL: ${url}`);
      } else if (isBlockedHost(new URL(url).hostname)) {
        errors.push(`Media URL host is not allowed: ${new URL(url).hostname}`);
      }
    }

    let publishAt: string | null = null;
    if (date && timeMinutes != null) {
      const instant = zonedDateTimeToUtc(date, timeMinutes, timeZone);
      if (!instant) {
        errors.push('Could not resolve date/time in the selected time zone');
      } else if (instant.getTime() < Date.now() - PAST_DATE_TOLERANCE_MS) {
        errors.push(
          mode === 'draft' ? 'Date must be in the future' : 'Schedule time must be in the future'
        );
      } else {
        publishAt = instant.toISOString();
      }
    }

    return {
      rowIndex,
      date,
      time: timeMinutes != null ? formatTimeMinutes(timeMinutes) : null,
      channels: channelTokens,
      channelIds,
      channelNames,
      text,
      mediaUrls,
      brief,
      publishAt,
      errors,
      warnings,
      valid: errors.length === 0,
    };
  });

  return {
    headers,
    mapped: {
      date: dateIdx >= 0 ? headers[dateIdx] : null,
      time: timeIdx >= 0 ? headers[timeIdx] : null,
      channels: channelIdx >= 0 ? headers[channelIdx] : null,
      text: textIdx >= 0 ? headers[textIdx] : null,
      mediaUrl: mediaIdx >= 0 ? headers[mediaIdx] : null,
      brief: briefIdx >= 0 ? headers[briefIdx] : null,
    },
    rows,
    validCount: rows.filter((r) => r.valid).length,
    errorCount: rows.filter((r) => !r.valid).length,
  };
}

/** The client who approves this row before it goes out, or null. */
function approverOfRow(
  row: CsvImportCreateBody['rows'][number],
  integrationById: ReadonlyMap<string, SocialIntegration>,
  approving: ReadonlyMap<string, ApprovingClient>
): ApprovingClient | null {
  const channels = row.channelIds.map((id) => integrationById.get(id)!);
  let client: ApprovingClient | null;
  try {
    client = approvingClientOf(
      channels.map((channel) => channel.customerId),
      approving
    );
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    throw new HttpError(error.status, `Row ${row.rowIndex}: ${error.message}`);
  }
  if (!client) return null;
  // The client must not be asked about a text the channel refuses later.
  for (const channel of channels) {
    const limit = integrationRegistry.get(channel.providerIdentifier)?.maxLength();
    const length = row.text.trim().length;
    if (limit && length > limit) {
      throw new HttpError(
        400,
        `Row ${row.rowIndex}: ${channel.name}: posts can be at most ${limit} characters (${length} used)`
      );
    }
  }
  return client;
}

export const csvImportService = {
  async preview(scope: ClientScope, body: CsvImportPreviewBody): Promise<CsvImportPreviewResponse> {
    const integrations = await integrationRepository.list(scope);
    const preview = buildPreviewRows(parseCsv(body.csv), integrations, body.timeZone, body.mode);
    return { ...preview, timeZone: body.timeZone, mode: body.mode };
  },

  async create(scope: ClientScope, body: CsvImportCreateBody): Promise<CsvImportCreateResponse> {
    const organizationId = scope.organizationId;
    const isDraft = body.mode === 'draft';
    const allChannelIds = [...new Set(body.rows.flatMap((row) => row.channelIds))];
    const integrations = await integrationRepository.findManyByIds(organizationId, allChannelIds);
    assertChannelsInScope(scope, integrations);

    if (integrations.length !== allChannelIds.length) {
      throw new HttpError(400, 'One or more channels no longer exist');
    }

    const integrationById = new Map(integrations.map((i) => [i.id, i]));
    // Only scheduling is affected: a draft always waits for the agency's own review first.
    const approving = isDraft
      ? new Map<string, ApprovingClient>()
      : await findApprovingClients(
          organizationId,
          integrations.map((i) => i.customerId)
        );
    const approverByRow = new Map<CsvImportCreateBody['rows'][number], ApprovingClient>();

    for (const row of body.rows) {
      const publishDate = new Date(row.publishAt);
      if (publishDate.getTime() < Date.now() - PAST_DATE_TOLERANCE_MS) {
        throw new HttpError(
          400,
          `Row ${row.rowIndex}: ${isDraft ? 'the date' : 'schedule time'} must be in the future`
        );
      }
      if (!row.text.trim() && row.mediaUrls.length === 0) {
        throw new HttpError(400, `Row ${row.rowIndex}: write something or attach media`);
      }
      if (!isDraft && isOnHold(row.text)) {
        throw new HttpError(400, `Row ${row.rowIndex}: ${HOLD_MESSAGE}`);
      }
      // The preview checked this, but the rows come back from the browser.
      if (row.mediaUrls.some((url) => isBlockedHost(new URL(url).hostname))) {
        throw new HttpError(400, `Row ${row.rowIndex}: media URL host is not allowed`);
      }
      for (const id of row.channelIds) {
        const integration = integrationById.get(id);
        if (!integration) {
          throw new HttpError(400, `Row ${row.rowIndex}: channel not found`);
        }
        // A draft can wait for its media or a reconnect; they are checked again before it publishes.
        if (isDraft) continue;
        if (integration.disabled) {
          throw new HttpError(400, `Row ${row.rowIndex}: ${integration.name} is disabled`);
        }
        if (integration.refreshNeeded) {
          throw new HttpError(
            400,
            `Row ${row.rowIndex}: ${integration.name} must be reconnected before posting`
          );
        }
        const problem =
          row.mediaUrls.length === 0 &&
          publishProblem(integration.providerIdentifier, { content: row.text, media: [] });
        if (problem) {
          throw new HttpError(400, `Row ${row.rowIndex}: ${integration.name}: ${problem}`);
        }
      }

      const approver = approverOfRow(row, integrationById, approving);
      if (approver) approverByRow.set(row, approver);
    }
    const askedClients = new Map([...approverByRow.values()].map((client) => [client.id, client]));
    for (const client of askedClients.values()) await assertActiveLogin(organizationId, client);

    const mediaByUrl = new Map<string, PostMedia>();
    const uniqueUrls = [...new Set(body.rows.flatMap((row) => row.mediaUrls))];
    for (const url of uniqueUrls) {
      try {
        const uploaded = await mediaService.uploadFromUrl(scope, url);
        mediaByUrl.set(url, {
          id: uploaded.id,
          url: uploaded.url,
          type: uploaded.type,
          format: uploaded.format,
          alt: uploaded.alt,
          ownAlt: true,
          mimeType: uploaded.mimeType,
          width: uploaded.width,
          height: uploaded.height,
          fileSize: uploaded.fileSize,
        });
      } catch (error) {
        if (!isDraft) throw error;
        // One dead link must not stop a month of drafts; the link stays in the brief instead.
        console.warn('[social] csv draft import could not add a media link', error);
      }
    }
    const mediaFailed = uniqueUrls.length - mediaByUrl.size;

    // Checked again with the real files, e.g. two videos for Facebook.
    for (const row of isDraft ? [] : body.rows) {
      const media = row.mediaUrls.map((url) => mediaByUrl.get(url)!);
      for (const id of row.channelIds) {
        const integration = integrationById.get(id)!;
        const problem = publishProblem(integration.providerIdentifier, {
          content: row.text,
          media,
        });
        if (problem) {
          throw new HttpError(400, `Row ${row.rowIndex}: ${integration.name}: ${problem}`);
        }
      }
    }

    const groupsData: CreateGroupData[] = body.rows.map((row) => {
      const media = row.mediaUrls.flatMap((url) => mediaByUrl.get(url) ?? []);
      const missing = row.mediaUrls.filter((url) => !mediaByUrl.has(url));
      const description = [row.brief, ...missing.map((url) => `Media link: ${url}`)]
        .filter(Boolean)
        .join('\n');
      const forClient = approverByRow.has(row);
      return {
        organizationId,
        group: randomUUID(),
        state: isDraft || forClient ? 'DRAFT' : 'QUEUE',
        approvalStep: isDraft ? 'INTERNAL' : forClient ? 'CLIENT' : null,
        description: description || null,
        publishDate: new Date(row.publishAt),
        tagIds: [],
        creationMethod: 'WEB',
        threads: row.channelIds.map((integrationId) => ({
          integrationId,
          firstComment: null,
          values: [{ content: row.text.trim(), media, delay: 0 }],
        })),
      };
    });

    await postRepository.createGroups(groupsData);

    if (!isDraft) {
      for (const data of groupsData) {
        await queueForPublishing(organizationId, data.group);
      }
    }
    for (const id of askedClients.keys()) alertClient(organizationId, id);

    await logAudit({
      action: 'post.csv_import',
      targetType: 'post_group',
      targetId: groupsData[0]?.group,
      metadata: {
        mode: body.mode,
        created: groupsData.length,
        sentToClient: approverByRow.size,
        mediaFailed,
        groups: groupsData.map((g) => g.group),
      },
    });

    return {
      mode: body.mode,
      created: groupsData.length,
      sentToClient: approverByRow.size,
      mediaFailed,
      groups: groupsData.map((g) => g.group),
    };
  },
};
