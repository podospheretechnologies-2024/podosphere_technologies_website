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
}

export type InboxAutoDecision =
  { type: 'handover' } | { type: 'rule'; rule: InboxAutoRuleItem } | { type: 'none' };

function normalize(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Whole words only, in any script: "rate" does not match "separate", and a Hindi word does not
 * match a longer one that only adds a vowel sign.
 */
export function hasKeyword(text: string, keywords: readonly string[]): boolean {
  const haystack = normalize(text);
  return keywords.some((keyword) => {
    const needle = normalize(keyword);
    if (!needle) return false;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(
      haystack
    );
  });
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
      (rule.when === 'always' || (rule.when === 'open_hours') === open) &&
      triggered(rule, event)
  );
  if (matches.length === 0) return { type: 'none' };
  const rank = (rule: InboxAutoRuleItem) => INBOX_AUTO_TRIGGERS.indexOf(rule.trigger);
  const [rule] = matches.sort((a, b) => rank(a) - rank(b) || a.priority - b.priority);
  return { type: 'rule', rule };
}
