/** Max data rows accepted in one CSV upload (excluding header). */
export const CSV_IMPORT_MAX_ROWS = 200;

/** Max CSV file size (1 MB of text is plenty for 200 caption rows). */
export const CSV_IMPORT_MAX_BYTES = 1_048_576;

/** Default wall-clock zone when the CSV has date + time without an offset. */
export const CSV_IMPORT_DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** `draft` waits for review in the calendar; `schedule` publishes by itself at the given time. */
export const CSV_IMPORT_MODES = ['draft', 'schedule'] as const;

export type CsvImportMode = (typeof CSV_IMPORT_MODES)[number];

/** Notes for whoever makes the picture or video; never published. */
export const CSV_BRIEF_MAX_LENGTH = 5_000;

export const CSV_DATE_HEADER_HINTS = [
  'date',
  'post date',
  'posting date',
  'scheduled',
  'schedule',
  'publish date',
  'day',
  'when',
] as const;

export const CSV_TIME_HEADER_HINTS = [
  'time',
  'hour',
  'publish time',
  'scheduled time',
  'post time',
  'posting time',
] as const;

export const CSV_CHANNEL_HEADER_HINTS = [
  'channels',
  'channel',
  'accounts',
  'account',
  'platforms',
  'platform',
  'integrations',
  'integration',
] as const;

export const CSV_TEXT_HEADER_HINTS = [
  'text',
  'content',
  'caption',
  'post',
  'message',
  'description',
  'body',
  'copy',
  'headline',
  'title',
] as const;

export const CSV_MEDIA_HEADER_HINTS = [
  'media url',
  'media urls',
  'media',
  'image url',
  'image urls',
  'video url',
  'video urls',
  'image',
  'video',
  'attachment',
  'attachments',
  'url',
] as const;

/**
 * A header with the word "brief", or one that starts with "visual", holds notes for the designer.
 * These are set aside before the text and media columns are looked up, so "content brief" is never
 * taken for the post text and "media brief" never for media links.
 */
export const CSV_BRIEF_HEADER_PATTERN = /\bbrief\b|^visuals?\b/;

/** "Visual URL" and the like hold a link, not notes. */
export const CSV_LINK_HEADER_PATTERN = /\b(urls?|links?)\b/;

export const CSV_BRIEF_HEADER_HINTS = ['brief', 'media brief', 'visual', 'visual brief'] as const;

/** Canonical column names shown in the template / docs. */
export const CSV_CANONICAL_COLUMNS = [
  'date',
  'time',
  'channels',
  'text',
  'media_url',
  'brief',
] as const;

export type CsvCanonicalColumn = (typeof CSV_CANONICAL_COLUMNS)[number];
