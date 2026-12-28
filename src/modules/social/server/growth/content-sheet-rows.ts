import { createHash } from 'node:crypto';
import { baseProvider, preferPages } from '../../config/channel-traits';
import type { GoogleSheetRow } from '../../types/google-sheets';

/**
 * Pure helpers that read one row of a client's content calendar sheet: whose row it is, what the
 * post says, where and when it goes. No I/O here so it is easy to unit test.
 */

export const SEVERAL_BRANDS = "This sheet has several brands. Choose this client's brand in Setup.";
export const SHARED_SHEET =
  'Another client uses the same sheet. Choose a tab or a brand for each client in Setup.';

type Values = Record<string, string>;

const header = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, ' ');

/** An error or a placeholder in the cell counts as empty. */
function realValue(value: string | undefined): string {
  const text = (value ?? '').trim();
  return /^(#(ref|n\/a|name|value|error)[!?]?|tbd|tba|n\/?a|[-–.]+)$/i.test(text) ? '' : text;
}

/** Columns in a fixed order: the database may hand the cells back in another order than the sheet. */
function columns(values: Values, skip: RegExp): { key: string; name: string }[] {
  return Object.keys(values)
    .map((key) => ({ key, name: header(key) }))
    .filter(({ name }) => !skip.test(name))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
}

function pickCell(values: Values, patterns: RegExp[], skip: RegExp): string | null {
  const all = columns(values, skip);
  for (const pattern of patterns) {
    for (const { key, name } of all) {
      const value = realValue(values[key]);
      if (pattern.test(name) && value) return value;
    }
  }
  return null;
}

export function pickValue(values: Values, hints: string[]): string | null {
  const entries = Object.entries(values).map(
    ([k, v]) => [k.trim().toLowerCase(), v.trim()] as const
  );
  for (const hint of hints) {
    const exact = entries.find(([k, v]) => k === hint && v);
    if (exact) return exact[1];
  }
  for (const hint of hints) {
    const partial = entries.find(([k, v]) => k.includes(hint) && v);
    if (partial) return partial[1];
  }
  return null;
}

export const PLATFORM_HINTS = ['platform', 'channel', 'network', 'social'];
export const FORMAT_HINTS = ['format', 'post type', 'content type', 'type'];
export const STATUS_HINTS = ['status', 'stage', 'approval'];

// ---------- whose row ----------

/** "Client approval" or "Brand colours" are not the column that says whose row it is. */
const NOT_A_BRAND_COLUMN =
  /\b(approv\w*|status|feedback|comments?|notes?|remarks?|reviews?|colou?rs?|guidelines?|links?|url|logo|handle|date|voice|tone|ok|sign|contact|email|phone|assets?|inputs?|changes?)\b/;
const BRAND_COLUMN = [/^brand( name)?$/, /^client( name)?$/, /\bbrands?\b/, /\bclients?\b/];

const brandKey = (value: string) => value.trim().toLowerCase();

/** The brand written in the row, "" when the cell is empty, null when there is no such column. */
function rowBrand(row: GoogleSheetRow): string | null {
  const all = columns(row.values, NOT_A_BRAND_COLUMN);
  for (const pattern of BRAND_COLUMN) {
    const column = all.find(({ name }) => pattern.test(name));
    if (column) return (row.values[column.key] ?? '').trim();
  }
  return null;
}

/** Distinct brands, as first spelled in the sheet. */
export function sheetBrands(rows: GoogleSheetRow[]): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const brand = rowBrand(row);
    if (brand && !seen.has(brandKey(brand))) seen.set(brandKey(brand), brand);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The part of a spreadsheet one client is linked to. */
export interface SheetClaim {
  tab: string | null;
  brand: string | null;
}

function claims(claim: SheetClaim, row: GoogleSheetRow): boolean {
  if (claim.tab && claim.tab !== row.sheetName) return false;
  return !claim.brand || brandKey(rowBrand(row) ?? '') === brandKey(claim.brand);
}

const closeness = (claim: SheetClaim) => (claim.brand ? 2 : 0) + (claim.tab ? 1 : 0);

const sameClaim = (a: SheetClaim, b: SheetClaim) =>
  a.tab === b.tab && brandKey(a.brand ?? '') === brandKey(b.brand ?? '');

/**
 * This client's rows. `others` are the other clients linked to the same spreadsheet: a row goes to
 * the client whose link names it most closely (brand, then tab, then the whole sheet).
 * With a `problem`, `rows` is empty; `shown` is what the Content tab may still list.
 */
export function clientRows(
  rows: GoogleSheetRow[],
  own: SheetClaim,
  others: SheetClaim[]
): { rows: GoogleSheetRow[]; shown: GoogleSheetRow[]; brands: string[]; problem: string | null } {
  const inTab = rows.filter((row) => !own.tab || row.sheetName === own.tab);
  const brands = sheetBrands(inTab);
  if (!own.brand && brands.length > 1) {
    return { rows: [], shown: inTab, brands, problem: SEVERAL_BRANDS };
  }
  const mine = inTab.filter(
    (row) =>
      claims(own, row) &&
      !others.some((other) => closeness(other) > closeness(own) && claims(other, row))
  );
  if (own.brand && !brands.some((brand) => brandKey(brand) === brandKey(own.brand!))) {
    const problem = `The brand "${own.brand}" is not in this sheet. Choose the brand again in Setup.`;
    return { rows: [], shown: [], brands, problem };
  }
  if (others.some((other) => sameClaim(own, other))) {
    return { rows: [], shown: mine, brands, problem: SHARED_SHEET };
  }
  return { rows: mine, shown: mine, brands, problem: null };
}

/** Whole words from the start: the tabs "Acme" and "Acme Foods Jan" both name "Acme Foods". */
function namesClient(tab: string, client: string): boolean {
  const [a, b] = [`${plain(tab)} `, `${plain(client)} `];
  return a.startsWith(b) || b.startsWith(a);
}

/** The first tab that is named after another client and not after this one. */
export function otherClientsTab(tabs: string[], own: string, others: string[]): string | null {
  const isOther = (tab: string) => others.some((client) => namesClient(tab, client));
  return tabs.find((tab) => !namesClient(tab, own) && isOther(tab)) ?? null;
}

// ---------- what the post says ----------

const NOT_A_TEXT_COLUMN =
  /\b(status|stage|type|pillar|format|links?|url|by|approv\w*|date|ideas?|notes?|count|length|brief|theme|category|bucket)\b/;
/** The first group with a column in the sheet decides, also when its cell is still empty. */
const CAPTION_COLUMNS = [
  /^(final )?captions?$/,
  /\bcaptions?\b/,
  /\bcopy\b/,
  /^(post )?(content|text|body|message|description)$/,
  /^post$/,
];

/** Puts a "CTA: ..." note on its own line, without the label. */
function unlabelCta(text: string): string {
  return text
    .replace(/[([]\s*CTA\s*[:：]\s*([^)\]]*)[)\]]/gi, (_, cta: string) => `\n${cta}`)
    .replace(/(^|[\s|•·]+)CTA(?:\s*[:：]|\s+[-–—]\s)\s*/gi, (_, before: string, at: number) => {
      if (at === 0) return '';
      return before.includes('\n') ? before.replace(/[^\n]/g, '') : '\n';
    })
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** The caption column only: a topic, hook or script is never used as the text of a post. */
export function draftText(values: Values): { text: string } | { problem: string } {
  const all = columns(values, NOT_A_TEXT_COLUMN);
  for (const pattern of CAPTION_COLUMNS) {
    const matches = all.filter(({ name }) => pattern.test(name));
    if (matches.length === 0) continue;
    const value = matches.map(({ key }) => realValue(values[key])).find(Boolean);
    const text = value ? unlabelCta(value) : '';
    return text ? { text } : { problem: 'No caption yet' };
  }
  return { problem: 'No caption column in this tab' };
}

const NOT_A_BRIEF_COLUMN = /\b(status|links?|url|date|by|captions?)\b/;
const topicOf = (values: Values) =>
  pickCell(
    values,
    [/\btopic\b/, /^(theme|idea|subject|title)$/, /\b(theme|idea|subject|title)\b/],
    NOT_A_BRIEF_COLUMN
  );

const BRIEF_MAX_LENGTH = 5000;

/** Notes for whoever makes the picture or video. Never published. */
export function draftBrief(values: Values): string | null {
  const lines = [
    ['Format', pickValue(values, FORMAT_HINTS)],
    ['Topic', topicOf(values)],
    ['Hook', pickCell(values, [/\bhook\b/, /\bheadline\b/], NOT_A_BRIEF_COLUMN)],
    [
      'Script',
      pickCell(values, [/\bscript\b/, /\boutline\b/, /\bstoryboard\b/], NOT_A_BRIEF_COLUMN),
    ],
  ].flatMap(([label, value]) => (value ? [`${label}: ${value}`] : []));
  return lines.join('\n').slice(0, BRIEF_MAX_LENGTH) || null;
}

/** True when the sheet says the row is finished, stopped or already posted. */
export function isClosed(values: Values): boolean {
  const status = (pickValue(values, STATUS_HINTS) ?? '')
    .toLowerCase()
    .replace(/\b(not|to be|will be)( yet)? (posted|published|done)\b/g, '');
  return /\b(posted|published|done|cancell?ed|rejected|hold)\b/.test(status);
}

// ---------- where and when ----------

/** `id` is the providerIdentifier; the ones after Google Business cannot be connected here. */
const PLATFORMS: { id: string; label: string; pattern: RegExp }[] = [
  { id: 'instagram', label: 'Instagram', pattern: /\binsta|\big\b|\bmeta\b/ },
  { id: 'facebook', label: 'Facebook', pattern: /facebook|\bfb\b|\bmeta\b/ },
  { id: 'linkedin', label: 'LinkedIn', pattern: /linked ?in|\bli\b/ },
  { id: 'threads', label: 'Threads', pattern: /\bthreads\b/ },
  { id: 'youtube', label: 'YouTube', pattern: /you ?tube|\byt\b/ },
  { id: 'pinterest', label: 'Pinterest', pattern: /pinterest/ },
  {
    id: 'google-business',
    label: 'Google Business',
    pattern: /\bgmb\b|\bgbp\b|google( my)? business/,
  },
  { id: 'x', label: 'X', pattern: /twitter|(^|[,/+&|;\n]|\band\b)\s*x\s*($|[,/+&|;\n]|\band\b)/ },
  { id: 'whatsapp', label: 'WhatsApp', pattern: /whats ?app/ },
  { id: 'tiktok', label: 'TikTok', pattern: /tik ?tok/ },
  { id: 'snapchat', label: 'Snapchat', pattern: /snapchat/ },
  { id: 'telegram', label: 'Telegram', pattern: /telegram/ },
  { id: 'website', label: 'Website', pattern: /\b(website|blog)\b/ },
  { id: 'email', label: 'Email', pattern: /\b(e-?mail|newsletter)\b/ },
];
const DEFAULT_PLATFORMS = ['instagram', 'facebook'];

const PERSONAL_PROFILE = /linked ?in \W?(personal|profile)\b/;

function platformText(values: Values): string {
  return (pickValue(values, PLATFORM_HINTS) ?? '').toLowerCase().replace(/_/g, ' ');
}

/** Part of `rowKey`: a page and a profile are both "linkedin", so no row is added a second time. */
export function namedPlatforms(values: Values): string[] {
  const text = platformText(values);
  return PLATFORMS.filter(({ pattern }) => pattern.test(text)).map(({ id }) => id);
}

/** The client's channels this row goes to: the ones it names, else all Instagram and Facebook. */
export function rowChannels<T extends { providerIdentifier: string }>(
  values: Values,
  channels: T[]
): { channels: T[] } | { problem: string } {
  const named = namedPlatforms(values);
  const wanted = named.length > 0 ? named : DEFAULT_PLATFORMS;
  const matches = channels.filter((channel) =>
    wanted.includes(baseProvider(channel.providerIdentifier))
  );
  // "LinkedIn" goes to the company page when there is one, "LinkedIn personal" to the profile.
  const personal = PERSONAL_PROFILE.test(platformText(values))
    ? matches.filter(({ providerIdentifier }) => wanted.includes(providerIdentifier))
    : [];
  if (matches.length > 0) {
    return { channels: personal.length > 0 ? personal : preferPages(matches) };
  }
  const labels = PLATFORMS.filter(({ id }) => wanted.includes(id)).map(({ label }) => label);
  return { problem: `${labels.join(named.length > 0 ? ' and ' : ' or ')} not connected` };
}

const NOT_A_TIME_COLUMN =
  /\b(status|taken|estimated|duration|zone|reading|video|shoot|edit|editing|design)\b/;

/** "6:30 PM", "6 pm", "18:30" or "6-7 PM" as minutes after midnight, null when it is not clear. */
export function parseTime(raw: string): number | null {
  const match = raw
    .toLowerCase()
    .match(
      /(?<![\d:.])(\d{1,2})(?:[:.](\d{2}))?(?:[:.]\d{2})?\s*(?:([ap])\.?\s?m\b)?(?:\s*(?:-|–|to)\s*(\d{1,2})(?:[:.]\d{2})?\s*([ap])\.?\s?m\b)?/
    );
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour > 23 || minute > 59) return null;
  let half = match[3];
  if (!half && match[5]) {
    // "11 - 1 PM" starts in the morning.
    const startsBefore = hour % 12 > Number(match[4]) % 12;
    half = startsBefore ? (match[5] === 'p' ? 'a' : 'p') : match[5];
  }
  if (!half || hour > 12) return match[2] ? hour * 60 + minute : null;
  if (hour === 0) return minute;
  return ((hour % 12) + (half === 'p' ? 12 : 0)) * 60 + minute;
}

export function rowMinute(values: Values): number | null {
  const raw = pickCell(values, [/^time$/, /\btimings?\b|\btime\b/], NOT_A_TIME_COLUMN);
  return raw ? parseTime(raw) : null;
}

// ---------- never twice ----------

const plain = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim() || value.trim();

/**
 * Stays the same when the row moves or its caption is edited. The platforms are part of it because
 * a sheet may plan one topic per platform in separate rows.
 */
export function rowKey(row: GoogleSheetRow & { dateValue: string }, text: string): string {
  const subject = plain(topicOf(row.values) ?? text);
  const parts = [row.sheetName, row.dateValue, subject, ...namedPlatforms(row.values)];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
