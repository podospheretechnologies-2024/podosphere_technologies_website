import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { readTextLimited } from '@/shared/server/public-fetch';
import { RESEARCH_LIMITS } from '../../config/research';
import { shorten } from '../ai/weekly-plan.learning';
import { isSensitive } from '../trends/sensitive';

/**
 * Headlines from the DOC 2.0 API of the GDELT Project: free, no key, and they have to be named where
 * the titles are shown. Only titles are used; the articles themselves are never opened.
 */
const NEWS_API = 'https://api.gdeltproject.org/api/v2/doc/doc';
/** GDELT asks for one request every five seconds at most. */
const PAUSE_MS = 5_500;
const TIMEOUT_MS = 20_000;
/** For all topics together, so that a slow service cannot hold up the report. */
const BUDGET_MS = 3 * 60 * 1000;
const PER_TOPIC = 6;
/** More than are kept, because some are the same story or bad news. */
const ASKED = 40;
const MAX_BYTES = 1024 * 1024;
const TITLE_LENGTH = 200;
const MAX_WORDS = 6;

export interface NewsItem {
  title: string;
  url: string;
  site: string;
  /** 'YYYY-MM-DD', or null when it is not given. */
  date: string | null;
}

export interface NewsResult {
  topic: string;
  items: NewsItem[];
  /** Why there is less than asked for, in words. */
  note: string | null;
}

/** Words only, because GDELT reads quotes, brackets, colons, minus signs and OR as commands. */
export function newsTopic(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word && !/^(?:OR|AND|NOT)$/.test(word))
    .slice(0, MAX_WORDS)
    .join(' ')
    .slice(0, RESEARCH_LIMITS.topic)
    .trim();
}

export function newsUrl(topic: string, { india }: { india: boolean }): string {
  const words = topic.includes(' ') ? `"${topic}"` : topic;
  return `${NEWS_API}?${new URLSearchParams({
    query: india ? `${words} sourcecountry:india` : words,
    mode: 'artlist',
    format: 'json',
    maxrecords: String(ASKED),
    timespan: '1m',
    sort: 'hybridrel',
  })}`;
}

/** '20261229T061500Z' → '2026-12-29' */
function newsDate(value: unknown): string | null {
  const [, year, month, day] = /^(\d{4})(\d{2})(\d{2})T/.exec(String(value ?? '')) ?? [];
  if (!year) return null;
  const key = `${year}-${month}-${day}`;
  return Number.isNaN(Date.parse(`${key}T00:00:00Z`)) ? null : key;
}

const titleKey = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/** The usable headlines of one answer; `seen` holds links and titles of earlier topics. */
export function readArticles(text: string, seen: Set<string> = new Set()): NewsItem[] {
  let answer: { articles?: unknown } | null;
  try {
    answer = JSON.parse(text);
  } catch {
    // GDELT answers its own errors as a sentence, with status 200.
    throw new HttpError(502, 'The news search did not take this topic. Try other words.');
  }
  const articles = Array.isArray(answer?.articles) ? answer.articles : [];
  const items: NewsItem[] = [];
  for (const raw of articles as Record<string, unknown>[]) {
    if (items.length === PER_TOPIC) break;
    const link = typeof raw?.url === 'string' && URL.canParse(raw.url) ? new URL(raw.url) : null;
    if (!link || !/^https?:$/.test(link.protocol) || link.username || link.password) continue;
    const title = shorten(
      String(raw.title ?? '')
        .replace(/[<>]/g, ' ')
        .replace(/\s+([,.:;!?])/g, '$1'),
      TITLE_LENGTH
    );
    if (!/\p{L}/u.test(title) || isSensitive(title)) continue;
    const keys = [`${link.hostname}${link.pathname}`, titleKey(title)];
    if (keys.some((key) => seen.has(key))) continue;
    for (const key of keys) seen.add(key);
    items.push({
      title,
      url: link.href,
      site: link.hostname.replace(/^www\./, ''),
      date: newsDate(raw.seendate),
    });
  }
  return items;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request after the other, also when two reports are made at the same time. */
let line: Promise<unknown> = Promise.resolve();
let lastAt = 0;
function inLine<T>(ask: () => Promise<T>): Promise<T> {
  const turn = line.then(async () => {
    const wait = lastAt + PAUSE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await ask();
    } finally {
      lastAt = Date.now();
    }
  });
  line = turn.catch(() => undefined);
  return turn;
}

async function ask(url: string, seen: Set<string>): Promise<NewsItem[]> {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(502, 'The news search is busy. It may work next time.');
  }
  return readArticles(await readTextLimited(response, MAX_BYTES), seen);
}

/** News of the last month, from India first. What fails becomes a note and never stops the report. */
export async function searchNews(topics: readonly string[]): Promise<NewsResult[]> {
  const until = Date.now() + BUDGET_MS;
  const seen = new Set<string>();
  const results: NewsResult[] = [];
  for (const raw of topics.slice(0, RESEARCH_LIMITS.topics)) {
    const topic = newsTopic(raw);
    const result: NewsResult = { topic: topic || raw.trim(), items: [], note: null };
    results.push(result);
    if (!topic) {
      result.note = 'There are no words in it to look up.';
      continue;
    }
    try {
      for (const india of [true, false]) {
        if (Date.now() > until) throw new HttpError(504, 'There was no time left for it.');
        result.items = await inLine(() => ask(newsUrl(topic, { india }), seen));
        if (result.items.length > 0) break;
      }
      if (result.items.length === 0) result.note = 'No news of the last month was found.';
    } catch (error) {
      result.note =
        error instanceof HttpError ? error.message : 'The news search did not answer in time.';
      if (!(error instanceof HttpError)) console.warn('[research] news search failed', error);
    }
  }
  return results;
}
