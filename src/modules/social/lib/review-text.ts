import { REVIEW_LIMITS, type ReviewLength } from '../config/review-card';

/**
 * What may happen to a customer's words before they stand on a picture. They are never rewritten:
 * personal data makes way for "…", and a long review ends earlier, both only when a person asks.
 */

export type PersonalKind = 'phone' | 'email' | 'link' | 'order';
export const PERSONAL_LABELS: Record<PersonalKind, string> = {
  phone: 'a phone number',
  email: 'an email or payment address',
  link: 'a link',
  order: 'an order or other number',
};

export interface PersonalBit {
  kind: PersonalKind;
  text: string;
  start: number;
  end: number;
}

export interface ReviewEdit {
  /** Put "…" in place of personal data. */
  hidePersonal: boolean;
  shortenTo: ReviewLength | null;
}

const DOTS = '…';

/** One space between words. The words themselves stay as they are. */
export function normaliseReview(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*/gu;
const LINK = /(?:https?:\/\/|www\.)\S+/giu;
/** An address without "www": a known ending, or any ending with a path behind it. */
const BARE_LINK =
  /(?<![\p{L}\p{N}@.-])(?:[\p{L}\p{N}-]+\.)+(?:(com|in|net|org|co|shop|store|online|xyz|biz|io|ly|gl)(?![\p{L}\p{N}])(?:\/\S*)?|\p{L}{2,}\/\S+)/giu;
/** Nine digits or more, however they are grouped. Shorter ones can be a date or a price. */
const PHONE = /(?<![\p{L}\p{Nd}])(?:\+\s?)?\(?\p{Nd}(?:[\s().-]{0,2}\p{Nd}){8,14}(?!\p{Nd})/gu;
const HASH_NUMBER = /#\s?\p{Lu}{0,5}-?\p{Nd}{3,}(?![\p{L}\p{Nd}])/gu;
/** "order no. 1042", "AWB: SR12345678"; the code is the last group. */
const NAMED_NUMBER =
  /(?<![\p{L}\p{M}])(?:orders?|invoice|bill|tracking|awb|booking|ऑर्डर|आर्डर|बिल)(?![\p{L}\p{M}])[\s.:#-]*(?:(?:number|no|id|नंबर|संख्या)(?![\p{L}\p{M}])[\s.:#-]*)?(?:is\s+|was\s+)?([\p{L}-]{0,6}\p{Nd}{4,}[\p{Nd}-]*)/giu;
const LONG_NUMBER = /(?<![\p{L}\p{Nd}.,])\p{Nd}{6,}(?!\p{Nd})/gu;
const MONEY_BEFORE = /(?:[₹$€£]|(?:^|\P{L})(?:rs|inr)\.?)\s*$/iu;

/** Phone numbers, emails, links and order numbers in a text, in the order in which they stand. */
export function findPersonal(text: string): PersonalBit[] {
  const found: PersonalBit[] = [];
  const add = (kind: PersonalKind, start: number, bit: string) => {
    const end = start + bit.length;
    if (bit && !found.some((other) => start < other.end && end > other.start)) {
      found.push({ kind, text: bit, start, end });
    }
  };
  const linkOf = (bit: string) => bit.replace(/[.,;:!?)\]}"'”’।…]+$/u, '');
  for (const match of text.matchAll(EMAIL)) add('email', match.index, match[0]);
  for (const match of text.matchAll(LINK)) add('link', match.index, linkOf(match[0]));
  for (const match of text.matchAll(BARE_LINK)) {
    // "Great quality.In love with it" only misses a space.
    if (match[1] !== 'In') add('link', match.index, linkOf(match[0]));
  }
  for (const match of text.matchAll(PHONE)) add('phone', match.index, match[0]);
  for (const match of text.matchAll(HASH_NUMBER)) add('order', match.index, match[0]);
  for (const match of text.matchAll(NAMED_NUMBER)) {
    add('order', match.index + match[0].length - match[1].length, match[1]);
  }
  for (const match of text.matchAll(LONG_NUMBER)) {
    if (!MONEY_BEFORE.test(text.slice(0, match.index))) add('order', match.index, match[0]);
  }
  return found.sort((a, b) => a.start - b.start);
}

function hidePersonal(text: string): string {
  let shown = '';
  let from = 0;
  for (const { start, end } of findPersonal(text)) {
    shown += text.slice(from, start) + DOTS;
    from = end;
  }
  return shown + text.slice(from);
}

/** The start of a review, up to the end of a word, with "…" behind it. */
export function shortenReview(text: string, max: number): string {
  const whole = normaliseReview(text);
  if (whole.length <= max) return whole;
  const lastSpace = whole.lastIndexOf(' ', max - 1);
  let start = whole.slice(0, lastSpace);
  if (lastSpace <= 0) {
    // One endless word: never inside a joined letter or an emoji.
    start = '';
    for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(
      whole
    )) {
      if (start.length + segment.length >= max) break;
      start += segment;
    }
  }
  return start.replace(/[\s.,;:!?…।–—-]+$/u, '') + DOTS;
}

export interface ReviewWords {
  /** What stands on the picture. */
  text: string;
  /** Personal data that is still in it. */
  personal: PersonalBit[];
  tooLong: boolean;
}

export function reviewWords(original: string, edit: ReviewEdit): ReviewWords {
  const whole = normaliseReview(original);
  const clean = edit.hidePersonal ? hidePersonal(whole) : whole;
  const text = edit.shortenTo ? shortenReview(clean, edit.shortenTo) : clean;
  // Looked for in all of it: a shorter text can end in the middle of a number.
  const personal = edit.hidePersonal ? [] : findPersonal(whole);
  return { text, personal, tooLong: text.length > REVIEW_LIMITS.words };
}

/** Why these words cannot go on a picture yet, or null. */
export function reviewWordsProblem({ text, personal, tooLong }: ReviewWords): string | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return 'Paste the words of the review first.';
  if (personal.length > 0) {
    const kinds = [...new Set(personal.map(({ kind }) => PERSONAL_LABELS[kind]))].join(' and ');
    return `The review holds ${kinds}: ${personal.map((bit) => bit.text).join(', ')}. Remove it first.`;
  }
  if (tooLong) {
    return `The review has ${text.length} characters. A picture takes ${REVIEW_LIMITS.words}, so shorten it first.`;
  }
  return null;
}

const CLAIMS =
  /(?<![\p{L}\p{M}])(?:cur(?:e|es|ed|ing)|heal(?:s|ed|ing)?|guarante\p{L}*|gaurante\p{L}*|miracle|permanent(?:ly)?|risk[- ]free|100\s?%\s?(?:results?|effective|works?|working|safe|cure)|diabetes|cancer|arthritis|thyroid|psoriasis|eczema|disease|side effects?|lost \d+\s?(?:kg|kgs|kilos?)|ilaa?j|bimaa?ri|jad se|(?:theek|thik) ho ga\p{L}*|इलाज|बीमारी|गारंटी|जड़ से|ठीक हो ग[\p{L}\p{M}]*|चमत्कार|मधुमेह|शुगर की|कैंसर|साइड इफेक्ट)(?![\p{L}\p{M}])/iu;

/** A gentle line for a review that sounds like a promise of a cure or a sure result, or null. */
export function claimWarning(text: string): string | null {
  const [claim] = CLAIMS.exec(text.normalize('NFC')) ?? [];
  return claim
    ? `This review says “${claim}”. In a post by the brand that can read as a promise of a cure or a sure result, which ad rules and platforms may not allow. Check with the client before you post it.`
    : null;
}

const TITLES = new Set(
  'mr mrs ms miss dr prof shri sri smt श्री श्रीमती डॉ'.normalize('NFC').split(' ')
);

/** Only the first name: "Dr. Priya Sharma" and "priya_sharma92" both become Priya's first name. */
export function firstNameOf(name: string): string {
  const words = name.normalize('NFC').match(/[\p{L}\p{M}\u200C\u200D'’]+/gu) ?? [];
  const first = words.find((word) => !TITLES.has(word.toLowerCase())) ?? '';
  let short = '';
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(first)) {
    if (short.length + segment.length > REVIEW_LIMITS.firstName) break;
    short += segment;
  }
  return short;
}
