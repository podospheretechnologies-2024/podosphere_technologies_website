import 'server-only';
import {
  BRAND_KIT_FIELD_MAX_LENGTH,
  BRAND_KIT_FIELDS,
  type BrandKitKey,
} from '../../config/brand-kit';
import { segmentLine } from '../../config/brand-research';
import type { AudienceSegment, BrandResearch, BrandSuggestion } from '../../types/brand-research';
import type { BrandResearchAnswer } from './brand-research.schema';
import { parseColour, type FoundColour, type FoundLogo, type FoundName } from './brand-research.site';

const MAX_OPTIONS = 4;
const OPTION_MAX_LENGTH = 300;

export const SOURCE_POSTS = 'recent posts';
export const SOURCE_APP = 'saved in the app';
export const SOURCE_GUESS = 'suggestion';

/** What the AI was given, to check its answer against. */
export interface ResearchFacts {
  /** The words of the website, posts, note and saved facts. Not the labels and addresses around them. */
  text: string;
  pagesRead: string[];
  hasPosts: boolean;
  colours: FoundColour[];
  logos: FoundLogo[];
  siteName: FoundName | null;
}

const COLOUR_FIELDS: readonly BrandKitKey[] = ['primary_colour', 'accent_colour', 'text_colour'];
/** Advice on how to post, where a number is a rule ("3 to 5 hashtags") and not a claim. */
const ADVICE_FIELDS: readonly BrandKitKey[] = [
  'logo_url',
  'brand_colours',
  'visual_style',
  'hashtag_style',
  ...COLOUR_FIELDS,
];

/** Facts the AI repeats to customers later, so an idea of its own must not be ticked by itself. */
const FACT_FIELDS: readonly BrandKitKey[] = ['what_we_sell', 'faq_answers'];

/**
 * Text from outside must not be able to close its own tag and pose as the task. That holds for the
 * answer too: it may quote a page, and the brand kit becomes part of every later prompt.
 */
export function withoutPromptTags(text: string): string {
  const tag = /<[\s/]*(input|web_page|recent_posts|saved|found_on_site|note|brand_kit)\b[^<>]{0,200}>?/gi;
  let [before, after] = ['', text];
  // Taking a tag out of the middle of another one leaves a whole one: "<</saved>/saved>".
  while (after !== before) [before, after] = [after, after.replace(tag, ' ')];
  return after;
}

function oneLine(text: string): string {
  return withoutPromptTags(text).replace(/\s+/g, ' ').trim().slice(0, OPTION_MAX_LENGTH);
}

/** Compared by value: "1,00,000", "100000" and "1,00,000.00" are the same number. */
function numbersIn(text: string): { shown: string; value: number }[] {
  return [...text.matchAll(/(?:₹|\$|€|£|rs\.?\s?)?\d[\d,]*(?:\.\d+)?\s?(?:%|\+|x\b|k\b|lakh|crore)?/gi)].map(
    ([shown]) => ({
      shown: shown.trim(),
      value: Number((shown.match(/\d[\d,]*(?:\.\d+)?/)?.[0] ?? '').replace(/,/g, '')),
    })
  );
}

/** Names the numbers that appear in nothing the AI read. "1)" and "2 lines" are left alone. */
export function unknownNumbers(value: string, facts: string): string[] {
  const known = new Set(numbersIn(facts).map((number) => number.value));
  const unknown = numbersIn(value).filter(
    ({ shown, value: amount }) => !known.has(amount) && (amount > 9 || /\D/.test(shown))
  );
  return [...new Set(unknown.map((number) => number.shown))];
}

function numberWarning(value: string, facts: ResearchFacts): string | null {
  const unknown = unknownNumbers(value, facts.text);
  return unknown.length > 0 ? `Check first: ${unknown.join(', ')} is in nothing we read.` : null;
}

/** Letters and digits only, so other spaces, quotes or emoji do not count as other words. */
function wordsOnly(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

function isCopied(value: string, facts: string): boolean {
  const known = wordsOnly(facts);
  return value
    .split('\n')
    .every((line) => known.includes(wordsOnly(line.replace(/^\W*(?:post\s*)?\d{1,2}\s*[:.)]/i, ''))));
}

/** The AI's name stands; a person looks when the site's own code says something quite different. */
function nameWarning(value: string, { siteName }: ResearchFacts): string | null {
  const [name, own] = [wordsOnly(value), wordsOnly(siteName?.name ?? '')];
  if (!siteName || !own || name.includes(own) || own.includes(name)) return null;
  return `Check first: the website calls itself "${oneLine(siteName.name)}" (${siteName.from}).`;
}

function warningFor(field: BrandKitKey, value: string, source: string, facts: ResearchFacts): string | null {
  if (field === 'example_posts' && !isCopied(value, facts.text)) {
    return 'Check first: this is not word for word in the posts we read.';
  }
  const invented = ADVICE_FIELDS.includes(field) ? null : numberWarning(value, facts);
  if (invented) return invented;
  if (field === 'brand_name') return nameWarning(value, facts);
  return FACT_FIELDS.includes(field) && source === SOURCE_GUESS
    ? "Check first: this is the AI's own idea, not something we read."
    : null;
}

/** Keeps a source only when it is true: a page that was read, or posts that exist. */
function checkedSource(source: string, facts: ResearchFacts): string {
  const text = source.trim().toLowerCase();
  const path = text.match(/^website:?\s*(\/[^\s,;)]*)?/);
  if (path) {
    const page = (path[1] ?? '/').replace(/(.)\/$/, '$1');
    const read =
      page === '/' ? facts.pagesRead[0] : facts.pagesRead.find((item) => item.toLowerCase() === page);
    return read ? `website: ${read}` : SOURCE_GUESS;
  }
  if (text.startsWith(SOURCE_POSTS)) return facts.hasPosts ? SOURCE_POSTS : SOURCE_GUESS;
  return text.startsWith(SOURCE_APP) ? SOURCE_APP : SOURCE_GUESS;
}

function empty(field: BrandKitKey): BrandSuggestion {
  return { field, value: '', confidence: 'low', source: SOURCE_GUESS, warning: null };
}

function fromAnswer(item: BrandResearchAnswer['fields'][number], facts: ResearchFacts): BrandSuggestion {
  const { field } = item;
  const value = withoutPromptTags(item.value).trim().slice(0, BRAND_KIT_FIELD_MAX_LENGTH);
  if (!value) return empty(field);

  if (field === 'logo_url') {
    // Only an address that is really on the site; the app loads this picture later.
    const logo = facts.logos.find((candidate) => candidate.url === value);
    return logo ? { ...item, value, source: `website: ${logo.from}`, warning: null } : empty(field);
  }
  if (COLOUR_FIELDS.includes(field)) {
    const hex = parseColour(value);
    if (!hex) return empty(field);
    const colour = facts.colours.find((candidate) => candidate.hex === hex);
    return colour
      ? { ...item, value: hex, source: `website: ${colour.from}`, warning: null }
      : {
          ...empty(field),
          value: hex,
          // The text colour is black or white by choice; the others should be the brand's own.
          warning: field === 'text_colour' ? null : 'Check first: this colour is not on the website.',
        };
  }

  const source = checkedSource(item.source, facts);
  const warning = warningFor(field, value, source, facts);
  const claimedSource = source !== SOURCE_GUESS || item.source.trim().toLowerCase() === SOURCE_GUESS;
  return { field, value, confidence: warning || !claimedSource ? 'low' : item.confidence, source, warning };
}

/** The AI's answer as one checked suggestion per field, in the order of the brand kit. */
export function toResearch(
  answer: BrandResearchAnswer,
  facts: ResearchFacts
): Pick<BrandResearch, 'suggestions' | 'objectives' | 'segments'> {
  // An objective is a direction; one with an invented target is of no use.
  const objectives = [...new Set(answer.objectives.map(oneLine).filter(Boolean))]
    .filter((objective) => unknownNumbers(objective, facts.text).length === 0)
    .slice(0, MAX_OPTIONS);
  const segments: AudienceSegment[] = answer.segments
    .map(({ name, who, pain, message }) => ({
      name: oneLine(name),
      who: oneLine(who),
      pain: oneLine(pain),
      message: oneLine(message),
    }))
    .filter((segment) => segment.name && segment.who)
    .slice(0, MAX_OPTIONS);

  const chosen = (field: BrandKitKey, value: string): BrandSuggestion =>
    value
      ? { field, value, confidence: 'medium', source: SOURCE_GUESS, warning: numberWarning(value, facts) }
      : empty(field);

  const suggestions = BRAND_KIT_FIELDS.map(({ key }) => {
    if (key === 'objective') return chosen(key, objectives[0] ?? '');
    if (key === 'target_segments') return chosen(key, segments.map(segmentLine).join('\n'));
    const item = answer.fields.find((entry) => entry.field === key);
    return item ? fromAnswer(item, facts) : empty(key);
  });
  return { suggestions, objectives, segments };
}
