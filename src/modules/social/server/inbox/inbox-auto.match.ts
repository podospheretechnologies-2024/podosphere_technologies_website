import { INBOX_AUTO_TRIGGERS, type InboxKind, type InboxPlatform } from '../../config/inbox';
import type { InboxAutoRuleItem, InboxAutoSettings } from '../../types/inbox';
import { isWithinBusinessHours } from '../whatsapp/auto-reply.match';
import { commentNeedsReply } from './inbox-sla';

export interface InboxAutoEvent {
  kind: InboxKind;
  platform: InboxPlatform;
  text: string;
  /** The person's first direct message in this chat. */
  firstMessage: boolean;
  /** Comments: the post it stands under. Null when Meta did not say, or for a direct message. */
  postExternalId: string | null;
}

export type InboxAutoDecision =
  { type: 'handover' } | { type: 'rule'; rule: InboxAutoRuleItem } | { type: 'none' };

/** Typed around a word, in a rule ("#demo", "“demo”") or in a comment. "c++", "c#" and ".net" stay. */
const BEFORE_WORD = /^(?:(?!\.)[\p{P}\p{Extended_Pictographic}\s])+/u;
const AFTER_WORD = /(?:(?![#%])[\p{P}\p{Extended_Pictographic}\s])+$/u;
/** Variation selectors, skin tones and joiners: invisible, and sent by some keyboards only. */
const INVISIBLE = /[\u200B-\u200D\u20E3\u2060\uFE0E\uFE0F]|\p{Emoji_Modifier}/gu;

/**
 * "Preço" = "preco". Only Latin letters lose their accents: in Hindi and many other scripts such a
 * mark is a vowel or makes another letter.
 */
function foldAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC');
}

function normalize(text: string): string {
  return foldAccents(text).replace(INVISIBLE, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function keywordPattern(keyword: string): RegExp | null {
  const typed = normalize(keyword);
  // A keyword that is only an emoji or a sign is looked for as it is.
  const word = typed.replace(BEFORE_WORD, '').replace(AFTER_WORD, '') || typed;
  if (!word) return null;
  let pattern = word
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // "call me" also finds "call-me", "don't" also finds "don’t".
    .replace(/(?<=[\p{L}\p{M}\p{N}])[\s\p{P}]+(?=[\p{L}\p{M}\p{N}])/gu, '[\\s\\p{P}]+');
  // "O8" and "08" look the same, and people type both.
  if (/^(?=.*\d)[\do]{2,}$/.test(word)) pattern = word.replace(/[0o]/g, '[0o]');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}])`, 'u');
}

/**
 * Whole words only, in any script: "rate" does not match "separate", and a Hindi word does not
 * match a longer one that only adds a vowel sign. Accents and O/0 follow OpenReply, see
 * THIRD_PARTY_NOTICES.md.
 */
export function hasKeyword(text: string, keywords: readonly string[]): boolean {
  const haystack = normalize(text);
  return keywords.some((keyword) => keywordPattern(keyword)?.test(haystack) ?? false);
}

export function isOpenHours(settings: InboxAutoSettings, now: Date): boolean {
  return isWithinBusinessHours(
    {
      businessHoursEnabled: true,
      businessHoursStart: settings.hoursStart,
      businessHoursEnd: settings.hoursEnd,
      businessHoursTimezone: settings.hoursTimezone,
      businessHoursDays: settings.hoursDays,
    },
    now
  );
}

function triggered(rule: InboxAutoRuleItem, event: InboxAutoEvent): boolean {
  switch (rule.trigger) {
    case 'keyword':
      return hasKeyword(event.text, rule.keywords);
    case 'first_message':
      return event.kind === 'dm' && event.firstMessage;
    case 'any':
      // "🔥" or "nice" under a post does not ask for an answer.
      return event.kind === 'dm' || commentNeedsReply(event.text);
  }
}

/** What to do with one message. Rules must belong to the client the message was written to. */
export function decideAutoReply(
  settings: InboxAutoSettings,
  rules: InboxAutoRuleItem[],
  event: InboxAutoEvent,
  now: Date = new Date()
): InboxAutoDecision {
  if (event.kind === 'dm' && hasKeyword(event.text, settings.handoverKeywords)) {
    return { type: 'handover' };
  }

  const open = isOpenHours(settings, now);
  const matches = rules.filter(
    (rule) =>
      rule.active &&
      (rule.source === 'both' || rule.source === event.kind) &&
      (rule.platform === null || rule.platform === event.platform) &&
      (rule.postExternalId === null ||
        (event.kind === 'comment' && rule.postExternalId === event.postExternalId)) &&
      (rule.when === 'always' || (rule.when === 'open_hours') === open) &&
      triggered(rule, event)
  );
  if (matches.length === 0) return { type: 'none' };
  const rank = (rule: InboxAutoRuleItem) => INBOX_AUTO_TRIGGERS.indexOf(rule.trigger);
  const general = (rule: InboxAutoRuleItem) => Number(rule.postExternalId === null);
  // A rule for this very post says more than any rule for all posts.
  const [rule] = matches.sort(
    (a, b) => general(a) - general(b) || rank(a) - rank(b) || a.priority - b.priority
  );
  return { type: 'rule', rule };
}
