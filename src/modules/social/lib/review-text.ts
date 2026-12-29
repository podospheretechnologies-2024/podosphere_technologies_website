import { REVIEW_LIMITS, type ReviewLength } from '../config/review-card';

/**
 * What may happen to a customer's words before they stand on a picture. They are never rewritten:
 * personal data makes way for "…", and a long review ends earlier, both only when a person asks.
 */

export type PersonalKind = 'phone' | 'email' | 'link' | 'handle' | 'order';
export const PERSONAL_LABELS: Record<PersonalKind, string> = {
  phone: 'a phone number',
  email: 'an email or payment address',
  link: 'a link',
  handle: 'an account name',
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
/** "@priya.sharma", but not "2 @ 500" or "@500". */
const HANDLE =
  /@(?=[\p{Nd}._]*\p{L})[\p{L}\p{M}\p{N}_](?:[\p{L}\p{M}\p{N}._]*[\p{L}\p{M}\p{N}_])?/gu;
/** "insta: priya", "IG id: priya", and with a dot, digit or "_" in it also "my insta is priya_s". */
const NAMED_HANDLE =
  /(?<![\p{L}\p{M}])(?:insta(?:gram)?|ig|fb|face\s?book|snap(?:chat)?|telegram|twitter|youtube|इंस्टा(?:ग्राम)?|इन्स्टा(?:ग्राम)?|फ़?ेसबुक)(?![\p{L}\p{M}])\s*(?:(?:(?:user\s?name|id|handle|account|page|profile|name|आईडी)(?![\p{L}\p{M}])\s*)?(?:(?:is|hai)\s+)?(?:[:=–-]\s*)?(?=[\p{L}\p{M}\p{N}]*[._\p{Nd}][\p{L}\p{N}_])|(?:(?:user\s?name|id|handle|account|page|profile|name|आईडी)\s*)?[:=]\s*)((?=[\p{Nd}._]*\p{L})[\p{L}\p{M}\p{N}_](?:[\p{L}\p{M}\p{N}._]*[\p{L}\p{M}\p{N}_])?)/giu;
/** Nine digits or more, however they are grouped. Shorter ones can be a date or a price. */
const PHONE = /(?<![\p{L}\p{Nd}])(?:\+\s?)?\(?\p{Nd}(?:[\s().-]{0,2}\p{Nd}){8,}/gu;
/** Dates, amounts of money, and years or round prices in a row: they look like parts of a phone number. */
const DATE = /(?<!\p{Nd})\p{Nd}{1,2}([-./])\p{Nd}{1,2}\1(?:\p{Nd}{4}|\p{Nd}{2})(?!\p{Nd})/gu;
const MONEY =
  /(?:[₹$€£]|(?<![\p{L}\p{M}])(?:rs|inr)\.?)\s*\p{Nd}[\p{Nd},]{0,11}(?:\.\p{Nd}{1,2})?(?![\p{Nd},])|(?<![\p{Nd},.])\p{Nd}[\p{Nd},]{0,8}\s?(?:\/-|₹|(?:rs|inr|rupees?|rupaye|रुपये|रुपए|रुपय)(?![\p{L}\p{M}]))/giu;
const YEARS_AND_PRICES =
  /(?<![\p{Nd}+(]|\p{Nd}[\s().-]{1,2})(?!18[06]0)(?:(?:19|20)\d\d|[1-9]\d?00|[1-5]\d\d00)(?:[\s.-]{1,2}(?:(?:19|20)\d\d|[1-9]\d?00|[1-5]\d\d00))+(?![\s().-]{0,2}\p{Nd})/gu;
const HASH_NUMBER = /#\s?\p{Lu}{0,5}-?\p{Nd}{3,}(?![\p{L}\p{Nd}])/gu;
/** "order no. 1042", "AWB: SR12345678"; the code is the last group. */
const NAMED_NUMBER =
  /(?<![\p{L}\p{M}])(?:orders?|invoice|bill|tracking|awb|booking|ऑर्डर|आर्डर|बिल)(?![\p{L}\p{M}])[\s.:#-]*(?:(?:number|no|id|नंबर|संख्या)(?![\p{L}\p{M}])[\s.:#-]*)?(?:is\s+|was\s+)?([\p{L}-]{0,6}\p{Nd}{4,}[\p{Nd}-]*)/giu;
const LONG_NUMBER = /(?<![\p{L}\p{Nd}.,])\p{Nd}{6,}(?!\p{Nd})/gu;

/** The same text with "x" for the digits of dates and amounts, so every place stays the same. */
function withoutPlainNumbers(text: string): string {
  return [DATE, MONEY, YEARS_AND_PRICES].reduce(
    (masked, plain) => masked.replace(plain, (bit) => bit.replace(/\p{Nd}/gu, 'x')),
    text
  );
}

/** Phone numbers, accounts, links and order numbers in a text, in the order in which they stand. */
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
  for (const match of text.matchAll(HANDLE)) add('handle', match.index, match[0]);
  for (const match of text.matchAll(NAMED_HANDLE)) {
    add('handle', match.index + match[0].length - match[1].length, match[1]);
  }
  const numbers = withoutPlainNumbers(text);
  for (const match of numbers.matchAll(PHONE)) add('phone', match.index, match[0]);
  for (const match of numbers.matchAll(HASH_NUMBER)) add('order', match.index, match[0]);
  for (const match of numbers.matchAll(NAMED_NUMBER)) {
    add('order', match.index + match[0].length - match[1].length, match[1]);
  }
  for (const match of numbers.matchAll(LONG_NUMBER)) add('order', match.index, match[0]);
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

/** Where the sentences of a text end. "Rs. 500", "Dr. Mehta" and "well..." do not end one. */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (const match of text.matchAll(/[.!?।]+["”’')\]]*(?=\s)/gu)) {
    if (match[0].startsWith('..')) continue;
    const before = text.slice(0, match.index);
    if (
      match[0].startsWith('.') &&
      /(?<![\p{L}\p{M}])(?:dr|mrs?|ms|smt|rs|no|st|vs|approx|\p{L}\p{M}*)$/iu.test(before)
    ) {
      continue;
    }
    ends.push(match.index + match[0].length);
  }
  return ends;
}

/** A sentence end earlier than this part of the wanted length would throw away too much. */
const LEAST_SENTENCE = 0.4;

/** The words that stay of a text that is too long: whole sentences if possible, else whole words. */
function keptStart(whole: string, max: number): string {
  const sentence = sentenceEnds(whole).findLast((end) => end < max && end >= max * LEAST_SENTENCE);
  const lastSpace = whole.lastIndexOf(' ', max - 1);
  let start = whole.slice(0, sentence ?? Math.max(lastSpace, 0));
  if (!start) {
    // One endless word: never inside a joined letter or an emoji.
    for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(
      whole
    )) {
      if (start.length + segment.length >= max) break;
      start += segment;
    }
  }
  return start.replace(/[\s.,;:!?…।–—-]+$/u, '');
}

/** The start of a review, up to the end of a sentence or a word, with "…" behind it. */
export function shortenReview(text: string, max: number): string {
  const whole = normaliseReview(text);
  return whole.length <= max ? whole : keptStart(whole, max) + DOTS;
}

/** Words that turn a sentence around. "par" and "पर" can also mean "on"; asking once more is fine. */
const TURN =
  /(?<![\p{L}\p{M}])(?:but|however|although|though|except|unfortunately|par|lekin|magar|kintu|parantu|halanki|halaanki|लेकिन|पर|मगर|किंतु|किन्तु|परंतु|परन्तु|हालांकि|हालाँकि)(?![\p{L}\p{M}])/iu;

/** The word after which something is missing now, such as "but", or null. */
function lostTurn(whole: string, kept: string): string | null {
  // From the start of the sentence that is cut: "Lovely, but the colour…" lost the main thing too.
  const isBehind = (end: number) => /\p{L}/u.test(whole.slice(kept.length, end));
  const from = sentenceEnds(whole).findLast((end) => !isBehind(end)) ?? 0;
  return TURN.exec(whole.slice(from).normalize('NFC'))?.[0] ?? null;
}

export interface ReviewWords {
  /** What stands on the picture. */
  text: string;
  /** Personal data that is still in it. */
  personal: PersonalBit[];
  tooLong: boolean;
  /** The end of the review is left out. */
  isCut: boolean;
  /** The word that turns the review around just before or in the part that is left out. */
  turn: string | null;
}

export function reviewWords(original: string, edit: ReviewEdit): ReviewWords {
  const whole = normaliseReview(original);
  const clean = edit.hidePersonal ? hidePersonal(whole) : whole;
  const isCut = edit.shortenTo !== null && clean.length > edit.shortenTo;
  const text = isCut ? shortenReview(clean, edit.shortenTo!) : clean;
  // Looked for in all of it: a shorter text can end in the middle of a number.
  const personal = edit.hidePersonal ? [] : findPersonal(whole);
  return {
    text,
    personal,
    tooLong: text.length > REVIEW_LIMITS.words,
    isCut,
    turn: isCut ? lostTurn(clean, text.slice(0, -DOTS.length)) : null,
  };
}

/** A clear line for a review that lost its "but", or null. */
export const turnWarning = ({ turn }: Pick<ReviewWords, 'turn'>): string | null =>
  turn
    ? `The words after “${turn}” are cut off. Without them the review may say something else than the customer meant. Read the whole review again before you use the short one.`
    : null;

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
  'mr mrs ms miss dr prof shri shree sri smt shrimati sir madam श्री श्रीमती डॉ डॉक्टर'
    .normalize('NFC')
    .split(' ')
);
const isTitle = (word: string) => TITLES.has(word.toLowerCase());

/** The words of a name, without titles. */
const nameWords = (name: string) =>
  name
    .normalize('NFC')
    // "Dr.Priya" and "Dr. Priya" are the same.
    .replace(/(?<![\p{L}\p{M}])(\p{L}[\p{L}\p{M}]*)\.(?=\p{L})/gu, (bit, word) =>
      isTitle(word) ? `${word} ` : bit
    )
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{M}\p{N}_@]+|[^\p{L}\p{M}\p{N}_@]+$/gu, ''))
    .filter((word) => word && !isTitle(word));

/** Only the first name: "Dr. Priya Sharma" becomes "Priya". An account name has none. */
export function firstNameOf(name: string): string {
  const [first = ''] = nameWords(name);
  if (/[@_\p{N}]|\.\p{L}/u.test(first)) return '';
  const [letters = ''] = first.match(/[\p{L}\p{M}\u200C\u200D'’]+/u) ?? [];
  let short = '';
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(
    letters
  )) {
    if (short.length + segment.length > REVIEW_LIMITS.firstName) break;
    short += segment;
  }
  return short;
}

/**
 * A first name to start with, from the name of an account. Only a full name is sure enough:
 * "Priya Sharma", but not "priya_sharma92", "Priya" or "Mrs Sharma". A person can type the others.
 */
export function suggestedFirstName(accountName: string): string {
  // What the website chat calls somebody without a name.
  if (/^Website visitor\b/.test(accountName) || nameWords(accountName).length < 2) return '';
  const first = firstNameOf(accountName);
  // "A. Kumar" only has an initial.
  return /\p{L}.*\p{L}|\p{L}\p{M}/u.test(first) ? first : '';
}
