import type { CsvImportMode } from '../config/csv-import';

export interface CsvImportRowPreview {
  rowIndex: number;
  date: string | null;
  time: string | null;
  channels: string[];
  channelIds: string[];
  channelNames: string[];
  text: string;
  mediaUrls: string[];
  /** Notes for the picture or video, or null. Never published. */
  brief: string | null;
  publishAt: string | null;
  /** The row cannot be imported until these are fixed. */
  errors: string[];
  /** Drafts only: what is still missing before the post can be published. */
  warnings: string[];
  valid: boolean;
}

export interface CsvImportPreviewResponse {
  headers: string[];
  mapped: {
    date: string | null;
    time: string | null;
    channels: string | null;
    text: string | null;
    mediaUrl: string | null;
    brief: string | null;
  };
  rows: CsvImportRowPreview[];
  validCount: number;
  errorCount: number;
  timeZone: string;
  /** The rules the rows were checked with; import them in the same mode. */
  mode: CsvImportMode;
}

export interface CsvImportCreateRow {
  /** 1-based spreadsheet row for error messages (matches preview.rowIndex). */
  rowIndex: number;
  publishAt: string;
  channelIds: string[];
  text: string;
  mediaUrls: string[];
  brief: string | null;
}

export interface CsvImportCreateResponse {
  mode: CsvImportMode;
  created: number;
  /** Scheduling only: how many of these wait for a client who approves posts first. */
  sentToClient: number;
  /** Drafts only: media links that could not be added; each is kept in the brief of its draft. */
  mediaFailed: number;
  groups: string[];
}
