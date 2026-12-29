import { apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import {
  INBOX_FILE_MAX,
  INBOX_FILE_TYPES,
  INBOX_LABEL_MAX,
  INBOX_LABELS_PER_THREAD,
  INSTAGRAM_DM_MAX_BYTES,
  type InboxFilterPlatform,
  type InboxKind,
  type InboxStatus,
  type InboxView,
} from '../config/inbox';
import { WEBSITE_PLATFORM } from '../config/website-chat';
import type {
  InboxAutoOverview,
  InboxAutoPost,
  InboxAutoRuleItem,
  InboxAutoSettings,
  InboxAutoTestInput,
  InboxAutoTestResult,
  InboxMessageItem,
  InboxNoteItem,
  InboxReplyResult,
  InboxThreadItem,
  InboxUploadedFile,
  SaveInboxAutoRuleInput,
  SaveInboxAutoSettingsInput,
} from '../types/inbox';
import type { InboxBulkAction, InboxBulkInput, InboxBulkResult } from '../types/inbox-tools';
import type { InboxAccess } from './inbox-access';
import { UNSUPPORTED_FILE_HELP, unsupportedByName } from './unsupported-file';

export const INBOX_API_ROUTE = '/api/social/inbox';
export const INBOX_AUTO_API_ROUTE = `${INBOX_API_ROUTE}/auto-replies`;
export const INBOX_PAGE_SIZE = 50;
export const INBOX_AUTO_NAME_MAX = 120;
export const INBOX_AUTO_SIGNATURE_MAX = 300;
export const INBOX_AUTO_NOTES_MAX = 4000;
export const LONG_FOR_INSTAGRAM =
  'The private message is longer than Instagram allows. Make it shorter.';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InboxMember extends InboxAccess {
  id: string;
  name: string;
  email: string;
}

export interface UpdateInboxThreadInput {
  assigneeId?: string | null;
  status?: InboxStatus;
  labels?: string[];
  unread?: boolean;
  autoPaused?: boolean;
}

export function sendJson<T>(
  url: string,
  method: 'POST' | 'PUT' | 'PATCH',
  body: unknown,
  headers?: Record<string, string>
): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export function updateInboxThread(
  id: string,
  input: UpdateInboxThreadInput
): Promise<InboxThreadItem> {
  return sendJson(`${INBOX_API_ROUTE}/${id}`, 'PATCH', input);
}

export function sendInboxReply(
  id: string,
  text: string,
  as: InboxKind,
  files: string[] = []
): Promise<InboxReplyResult> {
  return sendJson(`${INBOX_API_ROUTE}/${id}/reply`, 'POST', { text, as, files });
}

/** Stores one file for the next reply in this chat. Nothing is sent yet. */
export function uploadInboxFile(
  id: string,
  file: File,
  options?: UploadOptions
): Promise<InboxUploadedFile> {
  return uploadFile(
    `${INBOX_API_ROUTE}/${id}/files`,
    file,
    { 'X-File-Name': encodeURIComponent(file.name.toWellFormed()) },
    options
  );
}

/** Quick feedback in the browser; the server checks the real content. */
export function replyFileProblem(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (!(INBOX_FILE_TYPES as readonly string[]).includes(file.type)) {
    const known = unsupportedByName(file);
    return `${file.name}: ${
      known && known !== 'pdf'
        ? UNSUPPORTED_FILE_HELP[known]
        : 'only photos, MP4 videos and PDF files can be sent.'
    }`;
  }
  return file.size > INBOX_FILE_MAX ? `${file.name}: the file is larger than 25 MB.` : null;
}

/** What the composer says when only a part went out. */
export function partlySentText({ messages, unsent }: InboxReplyResult): string | null {
  if (!unsent) return null;
  const total = messages.length + unsent.files.length + (unsent.text ? 1 : 0);
  return `${messages.length} of ${total} sent. ${unsent.reason} What is still here was not sent. Press send to try only that again.`;
}

/** The files that did not go out, in their order, with why. Null when all of them did. */
export function filesLeft(uploaded: readonly InboxUploadedFile[], result: InboxReplyResult) {
  const left = uploaded.filter(({ token }) => result.unsent?.files.includes(token));
  return left.length > 0 ? { left, problem: partlySentText(result) ?? '' } : null;
}

export function addInboxNote(id: string, text: string): Promise<InboxNoteItem> {
  return sendJson(`${INBOX_API_ROUTE}/${id}/notes`, 'POST', { text });
}

export function triageInboxThread(id: string): Promise<InboxThreadItem> {
  return sendJson(`${INBOX_API_ROUTE}/${id}/triage`, 'POST', { includeDraft: true });
}

export function hideInboxComment(id: string): Promise<unknown> {
  return apiFetch(`${INBOX_API_ROUTE}/${id}/hide`, { method: 'POST' });
}

export function removeInboxComment(id: string): Promise<unknown> {
  return apiFetch(`${INBOX_API_ROUTE}/${id}/remove`, { method: 'POST' });
}

/**
 * Names the client the screen shows. The server otherwise uses the client picked at that moment,
 * and that may have been switched in another browser tab.
 */
export const forClient = (clientId: string) => ({ 'x-podo-client': clientId });

export function loadInboxAutoReplies(clientId: string): Promise<InboxAutoOverview> {
  return apiFetch(INBOX_AUTO_API_ROUTE, { headers: forClient(clientId) });
}

export function saveInboxAutoSettings(
  clientId: string,
  input: SaveInboxAutoSettingsInput
): Promise<InboxAutoOverview> {
  return sendJson(INBOX_AUTO_API_ROUTE, 'PUT', input, forClient(clientId));
}

export function saveInboxAutoRule(
  clientId: string,
  input: SaveInboxAutoRuleInput,
  id?: string
): Promise<InboxAutoRuleItem> {
  const url = `${INBOX_AUTO_API_ROUTE}/rules`;
  return id
    ? sendJson(`${url}/${id}`, 'PUT', input, forClient(clientId))
    : sendJson(url, 'POST', input, forClient(clientId));
}

export function deleteInboxAutoRule(clientId: string, id: string): Promise<{ ok: true }> {
  return apiFetch(`${INBOX_AUTO_API_ROUTE}/rules/${id}`, {
    method: 'DELETE',
    headers: forClient(clientId),
  });
}

export function testInboxAutoReply(
  clientId: string,
  input: InboxAutoTestInput
): Promise<InboxAutoTestResult> {
  return sendJson(`${INBOX_AUTO_API_ROUTE}/test`, 'POST', input, forClient(clientId));
}

export interface InboxFilters {
  platform: InboxFilterPlatform | '';
  kind: InboxKind | '';
  label: string;
  aiLabel: string;
  /** A member id, 'unassigned', or '' for everyone. */
  assigneeId: string;
}

export const NO_INBOX_FILTERS: InboxFilters = {
  platform: '',
  kind: '',
  label: '',
  aiLabel: '',
  assigneeId: '',
};

export function inboxListUrl(
  view: InboxView,
  search: string,
  filters: InboxFilters,
  before?: string
): string {
  const params = new URLSearchParams({ view, limit: String(INBOX_PAGE_SIZE) });
  for (const [name, value] of Object.entries(filters)) {
    // "Mine" already names the assignee.
    if (value && !(name === 'assigneeId' && view === 'mine')) params.set(name, value);
  }
  if (search.trim()) params.set('q', search.trim());
  if (before) params.set('before', before);
  return `${INBOX_API_ROUTE}?${params}`;
}

/** A chat that gets a new message while older pages load can come back twice. */
export function mergePages(pages: InboxThreadItem[][]): InboxThreadItem[] {
  return [...new Map(pages.flat().map((thread) => [thread.id, thread])).values()];
}

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function platformName(platform: string): string {
  if (platform === 'instagram') return 'Instagram';
  if (platform === 'facebook') return 'Facebook';
  if (platform === WEBSITE_PLATFORM) return 'Website';
  return platform;
}

export function kindName(kind: InboxKind | null): string | null {
  if (kind === 'comment') return 'Comment';
  return kind === 'dm' ? 'DM' : null;
}

export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters =
    words.length > 1
      ? [Array.from(words[0])[0], Array.from(words[1])[0]]
      : Array.from(words[0]).slice(0, 2);
  return letters.join('').toUpperCase();
}

function isSameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString();
}

function isYesterday(date: Date, now: Date): boolean {
  return isSameDay(date, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function dayLabel(iso: string, now: Date): string {
  const date = new Date(iso);
  if (isSameDay(date, now)) return 'Today';
  if (isYesterday(date, now)) return 'Yesterday';
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

/** Time for a chat of today, the day for an older one. */
export function formatWhen(iso: string, now: Date): string {
  const date = new Date(iso);
  if (isSameDay(date, now)) return formatTime(iso);
  if (isYesterday(date, now)) return 'Yesterday';
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

/** "5h 12m left" until `endsAt`, or null once that time has passed. */
export function timeLeft(endsAt: string | null, now: number): string | null {
  if (!endsAt) return null;
  const left = Math.min(new Date(endsAt).getTime() - now, DAY_MS);
  if (left <= 0) return null;
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.floor((left % 3_600_000) / 60_000);
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return minutes > 0 ? `${minutes}m left` : 'less than a minute left';
}

/** What the list says after a bulk action. */
export function bulkDoneText(
  { action, label, assigneeId }: Omit<InboxBulkInput, 'ids'>,
  { updated, skipped }: InboxBulkResult,
  members: InboxMember[]
): string {
  const assignee = members.find((member) => member.id === assigneeId)?.name;
  const done: Record<InboxBulkAction, string> = {
    close: 'closed',
    open: 'opened again',
    read: 'marked read',
    unread: 'marked unread',
    assign: assignee ? `assigned to ${assignee}` : 'no longer assigned',
    label: `labelled “${label ?? ''}”`,
  };
  const text = `${updated} ${updated === 1 ? 'chat' : 'chats'} ${done[action]}.`;
  return skipped > 0 ? `${text} ${skipped} skipped.` : text;
}

export type TimelineItem =
  | { type: 'day'; id: string; at: string }
  | { type: 'kind'; id: string; kind: InboxKind }
  | { type: 'message'; id: string; message: InboxMessageItem; startsRun: boolean }
  | { type: 'note'; id: string; note: InboxNoteItem };

/** Photos sent one after the other within this time show as one block. */
const ALBUM_GAP_MS = 2 * 60 * 1000;

const isPhotos = ({ body, media, hiddenAt }: InboxMessageItem) =>
  !body && !hiddenAt && media.length > 0 && media.every(({ type }) => type === 'image');

/** Messages and team notes in time order, with a day line and a tag where the kind changes. */
export function buildTimeline(messages: InboxMessageItem[], notes: InboxNoteItem[]) {
  const entries = [
    ...messages.map((message) => ({ at: message.createdAt, message, note: null })),
    ...notes.map((note) => ({ at: note.createdAt, message: null, note })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const items: TimelineItem[] = [];
  let previousAt: string | null = null;
  let previous: InboxMessageItem | null = null;
  let kind: InboxKind | null = null;

  for (const { at, message, note } of entries) {
    if (!previousAt || !isSameDay(new Date(previousAt), new Date(at))) {
      items.push({ type: 'day', id: `day-${at}`, at });
      previous = null;
    }
    previousAt = at;
    if (note) {
      items.push({ type: 'note', id: note.id, note });
      previous = null;
      continue;
    }
    if (message.kind && message.kind !== kind) {
      kind = message.kind;
      items.push({ type: 'kind', id: `kind-${message.id}`, kind });
      previous = null;
    }
    const startsRun =
      previous?.direction !== message.direction ||
      previous.sentBy !== message.sentBy ||
      previous.senderName !== message.senderName;
    const last = items.at(-1);
    if (
      !startsRun &&
      last?.type === 'message' &&
      isPhotos(last.message) &&
      isPhotos(message) &&
      new Date(at).getTime() - new Date(last.message.createdAt).getTime() < ALBUM_GAP_MS
    ) {
      const media = [...last.message.media, ...message.media];
      last.message = { ...last.message, media, createdAt: message.createdAt };
    } else {
      items.push({ type: 'message', id: message.id, message, startsRun });
    }
    previous = message;
  }
  return items;
}

/** Adds text under what is already typed, so nothing typed is lost. */
export function appendText(current: string, text: string): string {
  return current.trim() ? `${current.trimEnd()}\n${text}` : text;
}

/** The list with new entries added: trimmed, without repeats in another case, up to `max`. */
export function addTags(
  current: string[],
  raw: string,
  { max = INBOX_LABELS_PER_THREAD, maxLength = INBOX_LABEL_MAX } = {}
): string[] {
  const next = [...current];
  for (const part of raw.split(/[,\n]/)) {
    const tag = part.trim().replace(/\s+/g, ' ').slice(0, maxLength).trimEnd();
    const known = next.some((item) => item.toLowerCase() === tag.toLowerCase());
    if (tag && !known && next.length < max) next.push(tag);
  }
  return next;
}

export function newAutoRule(): SaveInboxAutoRuleInput {
  return {
    name: '',
    active: true,
    source: 'both',
    platform: null,
    postExternalId: null,
    trigger: 'keyword',
    keywords: [],
    when: 'always',
    replyWith: 'ai_draft',
    commentText: null,
    dmText: null,
    aiNotes: null,
    handOver: false,
    priority: 100,
  };
}

/** "26 Dec, Instagram: Comment DEMO and we will…" */
export function autoPostLabel({ publishedAt, platform, text }: InboxAutoPost): string {
  const day = new Date(publishedAt).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${day}, ${platformName(platform)}: ${text || 'No text'}`;
}

/** Limits a rule to one post. Then it answers comments, and only where that post stands. */
export function limitToPost(post: InboxAutoPost | null): Partial<SaveInboxAutoRuleInput> {
  return post
    ? { postExternalId: post.externalId, source: 'comment', platform: post.platform }
    : { postExternalId: null };
}

/** Texts that a rule with these options really uses; the form shows only those. */
export function autoRuleTexts({ source, replyWith }: SaveInboxAutoRuleInput) {
  return {
    comment: replyWith === 'text' && source !== 'dm',
    // The AI answers a comment in public; a private message after it is always fixed text.
    dm: replyWith === 'text' || (replyWith === 'ai_send' && source !== 'dm'),
    aiNotes: replyWith !== 'text',
  };
}

/** What is saved: no left-over text from fields that the chosen options hide. */
export function cleanAutoRule(rule: SaveInboxAutoRuleInput): SaveInboxAutoRuleInput {
  const uses = autoRuleTexts(rule);
  return {
    ...rule,
    name: rule.name.trim(),
    keywords: rule.trigger === 'keyword' ? rule.keywords : [],
    commentText: (uses.comment && rule.commentText?.trim()) || null,
    dmText: (uses.dm && rule.dmText?.trim()) || null,
    aiNotes: (uses.aiNotes && rule.aiNotes?.trim()) || null,
  };
}

/** Why a rule cannot be saved yet, or null. */
export function autoRuleProblem(rule: SaveInboxAutoRuleInput): string | null {
  const { name, trigger, keywords, replyWith, source, platform, commentText, dmText } =
    cleanAutoRule(rule);
  if (!name) return 'Give this rule a name.';
  if (trigger === 'keyword' && keywords.length === 0) return 'Add at least one word.';
  if (trigger === 'first_message' && source === 'comment') {
    return 'A first message is always a DM, so pick DMs.';
  }
  if (dmText && platform !== 'facebook' && isLongForInstagram(dmText)) return LONG_FOR_INSTAGRAM;
  if (replyWith !== 'text') return null;
  if (source === 'comment') {
    return commentText || dmText ? null : 'Write a public answer, a private message, or both.';
  }
  return dmText ? null : 'Write the private message.';
}

/** Why the settings cannot be saved yet, or null. */
export function autoSettingsProblem(settings: SaveInboxAutoSettingsInput): string | null {
  if (!settings.hoursStart || !settings.hoursEnd)
    return 'Set when your working hours start and end.';
  if (settings.hoursDays.length === 0) return 'Pick at least one working day.';
  const handover = settings.handoverMessage.trim();
  if (!handover) return 'Write the message for people who ask for a person.';
  return isLongForInstagram(handover) ? LONG_FOR_INSTAGRAM : null;
}

export function toAutoSettingsInput(settings: InboxAutoSettings): SaveInboxAutoSettingsInput {
  return {
    enabled: settings.enabled,
    hoursStart: settings.hoursStart,
    hoursEnd: settings.hoursEnd,
    hoursTimezone: settings.hoursTimezone,
    hoursDays: settings.hoursDays,
    handoverKeywords: settings.handoverKeywords,
    handoverMessage: settings.handoverMessage,
    signature: settings.signature,
    assigneeId: settings.assigneeId,
  };
}

/** What still has to be done before auto replies can be switched on, or null. */
export function autoReplyBlocker(
  overview: Pick<InboxAutoOverview, 'channels' | 'rules'>
): string | null {
  if (overview.channels.length === 0) {
    return 'Connect an Instagram or Facebook account for this client first.';
  }
  if (overview.channels.every((channel) => channel.needsReconnect)) {
    return 'Reconnect the account of this client first.';
  }
  return overview.rules.some((rule) => rule.active) ? null : 'Turn on at least one rule first.';
}

export type ComposerMode = InboxKind | 'note';

/**
 * Where typed text goes until the person picks something else. It never switches from private to
 * public by itself: when the same kind of answer is not possible, it falls back to a team note.
 */
export function defaultComposerMode(kind: InboxKind | null, canReplyAs: InboxKind[]): ComposerMode {
  if (kind) return canReplyAs.includes(kind) ? kind : 'note';
  return canReplyAs[0] ?? 'note';
}

/** Instagram counts bytes, not letters: one Hindi letter takes three. */
export function isLongForInstagram(text: string): boolean {
  return new TextEncoder().encode(text).length > INSTAGRAM_DM_MAX_BYTES;
}
