import { createHash } from 'node:crypto';

/** One event of a webhook delivery, ready to be saved once its account has an owner. */
export interface ParsedMetaEvent {
  object: string;
  field: string;
  accountId: string;
  dedupeKey: string;
  payload: Json;
  eventAt: Date;
}

export type Json = Record<string, unknown>;

/** The inbox reads these itself, so their text is never stored a second time. */
const INBOX_FIELDS = new Set(['feed', 'comments', 'messages', 'leadgen']);

/** `entry.messaging[]` names an event by its key; `changes[]` and the app settings by the field. */
const MESSAGING_FIELDS: Record<string, string> = {
  postback: 'messaging_postbacks',
  referral: 'messaging_referrals',
  reaction: 'message_reactions',
  read: 'message_reads',
  delivery: 'message_deliveries',
  message_edit: 'message_edits',
};
/** Instagram calls two of them differently. */
const SAME_FIELD: Record<string, string> = {
  messaging_referral: 'messaging_referrals',
  messaging_seen: 'message_reads',
};
const ENVELOPE_KEYS = new Set(['sender', 'recipient', 'timestamp', 'message', 'hop_context']);

const OBJECTS = new Set(['page', 'instagram', 'ad_account']);
const MAX_PAYLOAD_CHARS = 60_000;

export const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const asJson = (value: unknown): Json => (isJson(value) ? value : {});

export const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A text or number as trimmed text, else null. */
export function asText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Ad account ids come with and without their prefix; we save them as `act_123`. */
export const adAccountExternalId = (id: string) => (id.startsWith('act_') ? id : `act_${id}`);

/** Meta gives seconds in some webhooks and milliseconds in others. */
function eventTime(...values: unknown[]): Date {
  const now = Date.now();
  for (const value of values) {
    const time = Number(value);
    if (!(time > 0)) continue;
    const ms = time > 1e12 ? time : time * 1000;
    // A date the database cannot hold must not cost us the event.
    if (ms > 1e12 && ms < now + 24 * 60 * 60 * 1000) return new Date(ms);
  }
  return new Date(now);
}

/** What makes this event this event. Null: no id of its own, so the whole value counts. */
function stableId(field: string, value: Json): string | null {
  const sender = asText(asJson(value.sender).id);
  switch (field) {
    case 'messaging_postbacks':
      return asText(asJson(value.postback).mid);
    case 'message_referral':
      return asText(value.mid);
    case 'message_reads': {
      const read = asJson(value.read);
      const upTo = asText(read.mid) ?? asText(read.watermark);
      return sender && upTo ? `${sender}:${upTo}` : null;
    }
    case 'message_deliveries': {
      const upTo = asText(asJson(value.delivery).watermark);
      return sender && upTo ? `${sender}:${upTo}` : null;
    }
    case 'mention':
    case 'mentions':
    case 'live_comments': {
      const id = asText(value.comment_id) ?? asText(value.id);
      return id ? `${asText(value.verb) ?? ''}:${id}` : null;
    }
    case 'ad_recommendations': {
      const signature = asText(value.recommendation_signature);
      return signature ? `${signature}:${asText(value.recommendation_stage) ?? ''}` : null;
    }
    default:
      return null;
  }
}

function dedupeKey(object: string, accountId: string, field: string, value: Json, time: unknown) {
  // An ad can go back to an earlier status, so the same value at another time is another event.
  const own =
    stableId(field, value) ??
    `${object === 'ad_account' ? (asText(time) ?? '') : ''}${JSON.stringify(value)}`;
  return createHash('sha256').update([object, accountId, field, own].join('\n')).digest('hex');
}

/** Other people's words and names come with these, and no screen shows them: only this is kept. */
const PUBLIC_FIELDS = new Set(['mention', 'mentions', 'ratings', 'live_comments']);
const PUBLIC_KEYS = [
  'item',
  'verb',
  'id',
  'post_id',
  'comment_id',
  'media_id',
  'parent_id',
  'sender_id',
  'reviewer_id',
  'open_graph_story_id',
  'recommendation_type',
  'rating',
  'created_time',
];

function withoutPublicText(value: Json): Json {
  const kept = Object.fromEntries(
    PUBLIC_KEYS.flatMap((key) => {
      const text = asText(value[key]);
      return text === null ? [] : [[key, value[key]]];
    })
  );
  for (const key of ['from', 'media']) {
    const id = asText(asJson(value[key]).id);
    if (id) kept[key] = { id };
  }
  return kept;
}

/** The new text of an edited message belongs to the inbox, not in here. */
function withoutMessageText(value: Json): Json {
  if (!isJson(value.message_edit)) return value;
  const edit = { ...value.message_edit };
  delete edit.text;
  return { ...value, message_edit: edit };
}

function toEvent(
  object: string,
  accountId: string,
  rawField: string,
  rawValue: unknown,
  time: unknown
): ParsedMetaEvent {
  const field = SAME_FIELD[rawField] ?? rawField;
  const value = isJson(rawValue) ? withoutMessageText(rawValue) : { value: rawValue ?? null };
  const kept = PUBLIC_FIELDS.has(field) ? withoutPublicText(value) : value;
  const tooLarge = JSON.stringify(kept).length > MAX_PAYLOAD_CHARS;
  return {
    object,
    field: field.slice(0, 48),
    accountId: accountId.slice(0, 64),
    dedupeKey: dedupeKey(object, accountId, field, value, time),
    payload: tooLarge ? { tooLarge: true } : kept,
    eventAt: eventTime(value.timestamp, value.created_time, time),
  };
}

function messagingEvents(object: string, accountId: string, raw: unknown, time: unknown) {
  if (!isJson(raw)) return [];
  const envelope = { sender: raw.sender, recipient: raw.recipient, timestamp: raw.timestamp };
  const message = isJson(raw.message) ? raw.message : null;
  const events = Object.keys(raw)
    .filter((key) => !ENVELOPE_KEYS.has(key))
    .map((key) =>
      toEvent(
        object,
        accountId,
        MESSAGING_FIELDS[key] ?? key,
        { ...envelope, [key]: raw[key] },
        time
      )
    );
  // The first message from an ad says which ad it was. Only that part is kept.
  if (message && !message.is_echo && isJson(message.referral)) {
    const value = { ...envelope, mid: message.mid, referral: message.referral };
    events.push(toEvent(object, accountId, 'message_referral', value, time));
  }
  return events;
}

/** The events in a webhook delivery that the inbox does not handle. Skips whatever it cannot read. */
export function parseMetaEvents(payload: unknown): ParsedMetaEvent[] {
  const { object, entry } = asJson(payload);
  if (typeof object !== 'string' || !OBJECTS.has(object)) return [];
  const events: ParsedMetaEvent[] = [];
  for (const item of asList(entry)) {
    const { id, time, messaging, changes } = asJson(item);
    const entryId = asText(id);
    if (!entryId) continue;
    const accountId = object === 'ad_account' ? adAccountExternalId(entryId) : entryId;
    for (const raw of asList(messaging)) {
      events.push(...messagingEvents(object, accountId, raw, time));
    }
    for (const raw of asList(changes)) {
      const { field, value } = asJson(raw);
      if (typeof field !== 'string' || !field || INBOX_FIELDS.has(field)) continue;
      events.push(toEvent(object, accountId, field, value, time));
    }
  }
  return events;
}

/**
 * The same delivery with only the parts the inbox can walk through, so a shape we have not seen
 * before does not make it fail.
 */
export function readableForInbox(payload: unknown): {
  object?: string;
  entry: {
    id: string;
    time?: number;
    messaging: Json[];
    changes: { field: string; value: Json }[];
  }[];
} {
  const { object, entry } = asJson(payload);
  return {
    object: typeof object === 'string' ? object : undefined,
    entry: asList(entry).flatMap((item) => {
      const { id, time, messaging, changes } = asJson(item);
      const entryId = asText(id);
      if (!entryId) return [];
      return [
        {
          id: entryId,
          ...(typeof time === 'number' ? { time } : {}),
          messaging: asList(messaging).filter(isJson),
          changes: asList(changes).flatMap((raw) => {
            const { field, value } = asJson(raw);
            return typeof field === 'string' && isJson(value) ? [{ field, value }] : [];
          }),
        },
      ];
    }),
  };
}
