import { apiFetch } from '@/shared/lib/fetcher';
import { CSV_IMPORT_DEFAULT_TIMEZONE, type CsvImportMode } from '../config/csv-import';
import type {
  CsvImportCreateResponse,
  CsvImportCreateRow,
  CsvImportPreviewResponse,
} from '../types/csv-import';

const CSV_PREVIEW_ROUTE = '/api/social/posts/csv/preview';
const CSV_CREATE_ROUTE = '/api/social/posts/csv';

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || CSV_IMPORT_DEFAULT_TIMEZONE;
  } catch {
    return CSV_IMPORT_DEFAULT_TIMEZONE;
  }
}

export async function previewCsvImport(
  file: File,
  mode: CsvImportMode,
  timeZone: string = browserTimeZone()
): Promise<CsvImportPreviewResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('timeZone', timeZone);
  form.append('mode', mode);
  const preview = await apiFetch<CsvImportPreviewResponse>(CSV_PREVIEW_ROUTE, {
    method: 'POST',
    body: form,
  });
  // A server from before drafts existed knows no mode and would schedule these rows.
  if (preview.mode !== mode) {
    throw new Error('The app was just updated. Reload the page and try again.');
  }
  return preview;
}

/** The checked rows, only while they were checked for the mode the import button now names. */
export function previewForMode(
  preview: CsvImportPreviewResponse | null,
  mode: CsvImportMode
): CsvImportPreviewResponse | null {
  return preview?.mode === mode ? preview : null;
}

export async function createCsvImport(
  rows: CsvImportCreateRow[],
  mode: CsvImportMode,
  timeZone: string = browserTimeZone()
): Promise<CsvImportCreateResponse> {
  return apiFetch<CsvImportCreateResponse>(CSV_CREATE_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows, timeZone, mode }),
  });
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Main button of the dialog; `count` is null until a file is checked. */
export function csvImportButtonLabel(mode: CsvImportMode, count: number | null): string {
  if (mode === 'draft') return count === null ? 'Save drafts' : `Save ${plural(count, 'draft')}`;
  return count === null ? 'Schedule' : `Schedule ${plural(count, 'post')}`;
}

export function csvImportSuccessText({
  mode,
  created,
  sentToClient,
  mediaFailed,
}: CsvImportCreateResponse): string {
  if (mode === 'schedule') {
    const scheduled = created - sentToClient;
    const parts = [
      scheduled > 0 || sentToClient === 0 ? `Scheduled ${plural(scheduled, 'post')} from CSV` : '',
      sentToClient > 0 ? `Sent ${plural(sentToClient, 'post')} to the client for approval` : '',
    ];
    return parts.filter(Boolean).join('. ');
  }
  const saved = `Saved ${plural(created, 'draft')} from CSV for review`;
  return mediaFailed > 0
    ? `${saved}. ${plural(mediaFailed, 'media link')} could not be added; see the media note on the draft.`
    : saved;
}

/** Example rows for the coming days, because the import refuses dates in the past. */
export function csvTemplate(now: Date = new Date()): string {
  const day = (offset: number) =>
    new Date(now.getTime() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return `date,time,channels,text,media_url,brief
${day(7)},09:30,"instagram,facebook","Hello from the bulk import!",https://example.com/image.jpg,
${day(8)},18:00,linkedin,"LinkedIn-only post without media",,"Team photo at the office, natural light"
`;
}
