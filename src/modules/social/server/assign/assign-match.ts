import type { AssignChannel } from '../../config/chat-assign';
import { isWhatsAppUserId } from '../../config/whatsapp';
import { countryOfAnswer, countryOfNumber } from '../../lib/countries';
import { toWaId } from '../whatsapp/wa-id';

/** What the rules look at in a new chat or lead. */
export interface AssignSubject {
  channels: AssignChannel[];
  /** Two-letter code, or null when nobody can tell. */
  country: string | null;
  /** The ad, the form, the answers and the person's own words. */
  texts: string[];
}

export interface AssignRuleConditions {
  active: boolean;
  channels: string[];
  countries: string[];
  productWords: string[];
}

/** Country of a WhatsApp contact, from the number or from Meta's own id for the person. */
export function countryOfContact(waId: string): string | null {
  return isWhatsAppUserId(waId) ? waId.slice(0, 2) : countryOfNumber(waId);
}

/** Lead forms: what the person answered about the country counts more than their phone number. */
export function countryOfLead(answers: Record<string, string>, phone: string | null) {
  for (const [question, answer] of Object.entries(answers)) {
    const field = question
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    // A code only where nothing else can be meant: "no" is an answer before it is Norway.
    const codes = field === 'country' || field === 'country code';
    const country = field.includes('country') && countryOfAnswer(answer, { codes });
    if (country) return country;
  }
  const waId = toWaId(phone);
  return waId ? countryOfNumber(waId) : null;
}

const normal = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

/** The word on its own, also as a plural: "ring" is in "2 rings", not in "during". */
function saysWord(said: string, word: string): boolean {
  const wanted = normal(word)
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${wanted}(?:e?s)?(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(
    said
  );
}

/** The first active rule, in the order given, where every condition that is filled in holds. */
export function matchRule<T extends AssignRuleConditions>(
  rules: readonly T[],
  { channels, country, texts }: AssignSubject
): T | null {
  const said = normal(texts.join('\n'));
  return (
    rules.find(
      (rule) =>
        rule.active &&
        (rule.channels.length === 0 || channels.some((item) => rule.channels.includes(item))) &&
        (rule.countries.length === 0 || (country !== null && rule.countries.includes(country))) &&
        (rule.productWords.length === 0 || rule.productWords.some((word) => saysWord(said, word)))
    ) ?? null
  );
}

/**
 * The next person in turn, and where the turn is after that. `cursor` counts on when the list
 * changes, so nobody is skipped for long.
 */
export function nextInTurn(
  memberIds: readonly string[],
  cursor: number,
  eligible: ReadonlySet<string>
): { memberId: string; cursor: number } | null {
  for (let step = 0; step < memberIds.length; step += 1) {
    const index = (cursor + step) % memberIds.length;
    if (eligible.has(memberIds[index])) return { memberId: memberIds[index], cursor: index + 1 };
  }
  return null;
}
