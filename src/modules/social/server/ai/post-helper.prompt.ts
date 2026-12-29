/**
 * Suggestions for one post: what the AI is asked, and what is kept of its answer. Pure helpers;
 * loading and saving is in `post-helper.service.ts`. The same task goes to the client's AI provider
 * and into the work file, and both answers go through `cleanSuggestion`.
 */
import { z } from 'zod';
import { hasHold } from '../../config/hold';
import { POST_HELPER_LIMITS as LIMITS } from '../../config/post-helper';
import { POST_CONTENT_MAX_LENGTH } from '../../config/posts';
import { splitHashtags } from '../../lib/post-helper';
import type { PostSuggestion, SuggestedText } from '../../types/post-helper';
import { unknownFacts } from './campaign-theme.prompt';
import { quote, shorten } from './weekly-plan.learning';

const TextFormat = z.object({ text: z.string(), why: z.string() });

export const SuggestionFormat = z.object({
  opening: TextFormat,
  caption: TextFormat,
  keywords: z.object({ words: z.array(z.string()), line: z.string(), why: z.string() }),
  hashtags: z.object({ tags: z.array(z.string()), why: z.string() }),
  firstComment: TextFormat,
  altTexts: z.array(z.string()),
});
export type SuggestionAnswer = z.infer<typeof SuggestionFormat>;

export const SUGGEST_POST_TASK = `Your task is to improve one social media post that the team already wrote. You make suggestions; a person picks what goes in. Keep the topic, the facts and the language of the post.

Return all of these fields. Leave a text empty when you have nothing better than what is there.
- opening: one first line that makes people stop, at most ${LIMITS.opening} characters. It replaces the first line of the post, so the rest must still read well after it.
- caption: the whole post, better written: a strong first line, short paragraphs, a clear next step. It has the search words in natural sentences. No hashtags in it.
- keywords.words: 3 to ${LIMITS.keywords} words or short phrases that this audience would type into the search of Instagram or Google to find such a post. No "#".
- keywords.line: one natural sentence, at most ${LIMITS.keywordLine} characters, that has the most important of these words in it and can stand at the end of the post as it is now.
- hashtags.tags: 3 to ${LIMITS.hashtags} hashtags that are about this very post. Specific ones, no general ones like #love or #business, no made-up ones apart from the brand name.
- firstComment: a short comment by the brand under the post that starts a conversation, at most ${LIMITS.firstComment} characters. No hashtags.
- altTexts: one description per picture in the list of pictures, in order, for people who cannot see it, at most ${LIMITS.altText} characters. Describe only what the notes of the input say about the picture. When they say nothing, return an empty text for it. Never guess.
- every why: one short line, in simple English for the team, on what this changes for the reader. Never give a number, and never promise reach, views, sales or a ranking.

Use only facts from the post, its notes and the brand kit. Never invent an offer, price, number, date, result, client name or link. Never use words the brand kit asks to avoid.
Do not open like one of the recent posts.`;

export interface HelperInput {
  content: string;
  channels: readonly string[];
  maxLength: number | null;
  /** What the picture or video should show, written by the team or the weekly plan. */
  mediaBrief: string | null;
  media: readonly { id: string; type: string; alt: string | null }[];
  recent: readonly string[];
}

const BRIEF_LENGTH = 1000;

/** The post as material: angle brackets are taken out, so that it cannot close a tag. */
export function postInput({
  content,
  channels,
  maxLength,
  mediaBrief,
  media,
}: HelperInput): string {
  const pictures = media.filter((item) => item.type === 'image');
  return [
    `Channels: ${channels.map((name) => quote(name, 60)).join(', ')}`,
    ...(maxLength ? [`Longest caption allowed: ${maxLength} characters`] : []),
    `Media: ${media.length === 0 ? 'none yet' : `${pictures.length} pictures, ${media.length - pictures.length} videos`}`,
    ...(mediaBrief ? [`Notes on the picture or video: ${quote(mediaBrief, BRIEF_LENGTH)}`] : []),
    ...pictures.map(
      (item, index) => `Picture ${index + 1}: ${quote(item.alt ?? '', 300) || '(no notes)'}`
    ),
    `<post>\n${content.replace(/[<>]/g, ' ').trim()}\n</post>`,
  ].join('\n');
}

export function recentFact(recent: readonly string[]): string {
  return recent.length
    ? `Recent posts of this client, newest first:\n${recent.map((text) => `- ${text}`).join('\n')}`
    : '';
}

// ------------------------------------------------------------------------- what is kept

/** Hosts with or without https and a path; the ending in small letters, so not "design.In this". */
const LINK =
  /(?:https?:\/\/|www\.)?(?:[\p{L}\p{N}-]+\.)+\p{Ll}{2,}(?:\/[^\s"'()<>[\]{}\u0964]*)?/gu;
const PHONE = /\+?\d[\d ()-]{8,}\d/g;
const PLACEHOLDER = /\[[^\]]*\]/;
/** A reason with a figure or a promise is one that nobody measured. */
const CLAIM =
  /\d|%|\b(?:reach|views?|impressions?|viral|trending|algorithm|rank(?:s|ing)?|search volume|guarantee[ds]?|sales|conversions?|followers)\b/i;
/** Words or hashtags of an answer that are looked at. */
const MAX_LISTED = 30;
const TAG = /^[\p{L}\p{M}\p{N}_]{2,50}$/u;

/** Cut before anything else, because an answers file can hold a text of any length. */
export function plain(text: string): string {
  return text
    .slice(0, POST_CONTENT_MAX_LENGTH)
    .replace(/\r\n?/g, '\n')
    .replace(/\*\*|^#{1,6} /gm, '')
    .replace(/(^|\s)__([^_\n]+)__(?![\p{L}\p{N}_])/gu, '$1$2')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function linksOf(text: string): string[] {
  return (text.match(LINK) ?? []).map((link) =>
    link
      .toLowerCase()
      .replace(/^(?:https?:\/\/)?(?:www\.)?/, '')
      .replace(/[^\p{L}\p{N}]+$/u, '')
  );
}

/** Links and phone numbers that are not in `known`. The home page of a known link is fine. */
export function hasNewContact(text: string, known: string): boolean {
  const links = linksOf(known);
  const allowed = new Set([...links, ...links.map((link) => link.split('/')[0])]);
  const digits = known.replace(/\D/g, '');
  return (
    linksOf(text).some((link) => !allowed.has(link)) ||
    (text.match(PHONE) ?? []).some((number) => {
      const plainNumber = number.replace(/\D/g, '');
      return plainNumber.length >= 10 && !digits.includes(plainNumber.slice(-10));
    })
  );
}

/** Whole words only: "win" is not in "winter". */
export function hasAvoided(text: string, avoid: string): boolean {
  const padded = (value: string) =>
    ` ${value
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}%]+/gu, ' ')
      .trim()} `;
  const words = avoid.split(/[,;\n]/).filter((word) => padded(word).trim().length > 1);
  return words.some((word) => padded(text).includes(padded(word)));
}

interface Checks {
  /** Everything that is known: the post, its notes and the brand kit. */
  known: string;
  /** `words_to_avoid` of the brand kit. */
  avoid: string;
}

function isUsable(text: string, { known, avoid }: Checks): boolean {
  return (
    /\p{L}/u.test(text) &&
    !hasHold([{ content: text }]) &&
    !PLACEHOLDER.test(text) &&
    unknownFacts(text, known).length === 0 &&
    !hasNewContact(text, known) &&
    !hasAvoided(text, avoid)
  );
}

function why(text: string): string {
  const line = shorten(plain(text), LIMITS.why);
  return CLAIM.test(line) ? '' : line;
}

function suggested(
  answer: SuggestionAnswer['opening'],
  text: string,
  maxLength: number,
  checks: Checks
): SuggestedText | null {
  return text.length <= maxLength && isUsable(text, checks) ? { text, why: why(answer.why) } : null;
}

const oneLine = (text: string) => plain(text).replace(/\s+/g, ' ');

/** The parts of an answer that can be shown. Null when nothing is left. */
export function cleanSuggestion(
  answer: SuggestionAnswer,
  post: Pick<HelperInput, 'content' | 'maxLength' | 'mediaBrief' | 'media'>,
  { brand, avoid }: { brand: string; avoid: string }
): PostSuggestion | null {
  const pictures = post.media.filter((item) => item.type === 'image');
  const current = splitHashtags(post.content.trim()).text;
  const checks: Checks = {
    avoid,
    known: [
      post.content,
      post.mediaBrief ?? '',
      ...pictures.map((item) => item.alt ?? ''),
      brand,
    ].join('\n'),
  };

  const openingText = oneLine(answer.opening.text);
  const opening = current.startsWith(openingText)
    ? null
    : suggested(answer.opening, openingText, LIMITS.opening, checks);

  const captionText = splitHashtags(plain(answer.caption.text)).text;
  const caption =
    captionText === current
      ? null
      : suggested(answer.caption, captionText, post.maxLength ?? Infinity, checks);

  const words = [
    ...new Map(
      answer.keywords.words
        .slice(0, MAX_LISTED)
        .map((word) => oneLine(word).replace(/^#+/, ''))
        .filter((word) => word.length <= LIMITS.keyword && isUsable(word, checks))
        .map((word) => [word.toLowerCase(), word])
    ).values(),
  ].slice(0, LIMITS.keywords);
  const lineText = oneLine(answer.keywords.line);
  const line = lineText.length <= LIMITS.keywordLine && isUsable(lineText, checks) ? lineText : '';

  const tags = [
    ...new Map(
      answer.hashtags.tags
        .slice(0, MAX_LISTED)
        .map((tag) => tag.slice(0, 100).trim().replace(/^#+/, '').replace(/\s+/g, ''))
        .filter((tag) => TAG.test(tag) && /\p{L}/u.test(tag) && isUsable(tag, checks))
        .map((tag) => [tag.toLowerCase(), `#${tag}`])
    ).values(),
  ].slice(0, LIMITS.hashtags);

  const firstComment = suggested(
    answer.firstComment,
    splitHashtags(plain(answer.firstComment.text)).text,
    LIMITS.firstComment,
    checks
  );

  const altTexts = pictures.flatMap(({ id }, index) => {
    const text = oneLine(answer.altTexts[index] ?? '');
    return text.length <= LIMITS.altText && isUsable(text, checks) ? [{ mediaId: id, text }] : [];
  });

  const suggestion: PostSuggestion = {
    opening,
    caption,
    keywords: words.length ? { words, line, why: why(answer.keywords.why) } : null,
    hashtags: tags.length ? { tags, why: why(answer.hashtags.why) } : null,
    firstComment,
    altTexts,
  };
  const isEmpty =
    !opening &&
    !caption &&
    !words.length &&
    !tags.length &&
    !firstComment &&
    !altTexts.some(Boolean);
  return isEmpty ? null : suggestion;
}
