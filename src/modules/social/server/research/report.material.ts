/** What the report is made from: everything that was read, with a short name for each source. Pure. */
import type {
  CompareAccount,
  ComparePost,
  ReelBreakdown,
  ReportNumbers,
  ReportSource,
  ResearchReport,
} from '../../types/research';
import type { SiteRead } from '../ai-team/research.site';
import { quote, shorten } from '../ai/weekly-plan.learning';
import type { NewsResult } from './news';
import { fairCut, hostLabel } from './report.checks';

export interface SourceText {
  id: string;
  title: string;
  kind: 'NOTE' | 'LINK' | 'FILE';
  url: string | null;
  text: string;
  /** Only the first part of it came. */
  isCut?: boolean;
}

/** One of our own published posts, with its numbers in words. */
export interface OwnPost {
  rank: 'best' | 'least' | 'recent';
  kind: string;
  channel: string;
  /** "Mon 18:00" */
  when: string;
  numbers: string;
  caption: string;
  url: string | null;
}

export interface ReelNote {
  title: string;
  handle: string | null;
  link: string | null;
  isOurs: boolean;
  breakdown: ReelBreakdown;
}

export interface TrendNote {
  title: string;
  url: string;
  source: string;
}

/** One thing the AI may point to. */
export interface KeyedSource extends ReportSource {
  key: string;
  /** Whom it tells about. "both" is the table that compares us with the others. */
  side: 'ours' | 'others' | 'both';
}

export interface ReportMaterial {
  sources: KeyedSource[];
  read: ResearchReport['read'];
  numbers: ReportNumbers;
  input: string;
  /** What the client says about itself; facts for an idea may come from here. */
  ourText: string;
  /** Words of other people, to see that nothing was copied. */
  otherText: string;
  /** Counted by the app: the table and the numbers of posts. */
  factsText: string;
  otherNames: string[];
}

export const NUMBERS_KEY = 'A1';
/** With the task and the brand kit this stays well inside what every AI service takes at once. */
export const INPUT_BUDGET = 90_000;
/** Headings, ids and tags around the texts. */
const OVERHEAD = 4_000;
/** Of the room that the short lists leave: client data first, then pages. */
const SOURCE_SHARE = 0.55;
const MAX = { own: 21, reels: 6, rivalPosts: 18, trends: 15, accounts: 12, topics: 40 };
const REEL_LENGTH = 1_700;
const FIRST_PART = 'Only the first part was read.';

const oneLine = (text: string) => text.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
const percent = (share: number) => `${Math.round(share * 100)}%`;
const round = (value: number) => Math.round(value * 10) / 10;

export function numbersLine({ handle, isOurs, numbers }: ReportNumbers['accounts'][number]) {
  const name = `${quote(handle, 60)}${isOurs ? ' (our client)' : ''}`;
  if (!numbers) return `${name} | no numbers`;
  const { followers, posts, postsPerWeek, mix, usual, usualRate, bestKind, bestDay } = numbers;
  return [
    name,
    followers === null ? 'followers not given' : `followers ${followers}`,
    `${posts} posts read`,
    ...(postsPerWeek === null ? [] : [`${round(postsPerWeek)} posts a week`]),
    `reels ${percent(mix.reel)}, carousels ${percent(mix.carousel)}, pictures ${percent(mix.picture)}`,
    ...(usual === null ? [] : [`likes and comments of a usual post ${round(usual)}`]),
    ...(usualRate === null ? [] : [`that is ${round(usualRate)} per 100 followers`]),
    ...(bestKind ? [`best kind: ${bestKind}`] : []),
    ...(bestDay ? [`best day: ${bestDay}`] : []),
  ].join(' | ');
}

export function reelText({ breakdown }: ReelNote): string {
  const { summary, hook, shots, audio, callToAction, whyItWorks, pace } = breakdown;
  const list = (values: readonly string[], length: number) =>
    values
      .map((value) => oneLine(value))
      .filter(Boolean)
      .join(' / ')
      .slice(0, length);
  return [
    `What it is: ${oneLine(summary)}`,
    `First ${round(hook.until)} seconds: ${oneLine(hook.what)}`,
    `Pace: ${pace.cuts} cuts, ${round(pace.averageSeconds)} seconds each`,
    `Scenes: ${list(
      shots.map((shot) => shot.seen),
      500
    )}`,
    `Words on screen: ${list(
      shots.map((shot) => shot.screenText),
      250
    )}`,
    `Spoken: ${list(
      shots.map((shot) => shot.spoken),
      300
    )}`,
    `Sound: ${list([audio.voice, audio.music, audio.effects], 150)}`,
    `End: ${oneLine(callToAction)}`,
    `Why it may work (a guess): ${list(whyItWorks, 250)}`,
  ]
    .join('\n')
    .slice(0, REEL_LENGTH);
}

const pageText = ({ title, headings, buttons, text }: SiteRead['pages'][number]) =>
  [
    `Title: ${oneLine(title ?? '')}`,
    `Headings: ${headings.map(oneLine).join(' | ')}`,
    `Buttons: ${buttons.map(oneLine).join(' | ')}`,
    `Text: ${oneLine(text)}`,
  ].join('\n');

const count = (value: number, one: string, many = `${one}s`) =>
  `${value} ${value === 1 ? one : many}`;

export function reportMaterial({
  clientName,
  today,
  days,
  texts,
  own,
  ownCount = own.length,
  reels,
  accounts,
  ownSite,
  sites,
  trends,
  news,
  plannedTopics,
  wish,
}: {
  clientName: string;
  /** 'YYYY-MM-DD' */
  today: string;
  /** Days the numbers are made of. */
  days: number;
  texts: readonly SourceText[];
  own: readonly OwnPost[];
  /** How many there are; `own` holds those that are read. */
  ownCount?: number;
  reels: readonly ReelNote[];
  accounts: readonly CompareAccount[];
  ownSite: SiteRead | null;
  sites: readonly SiteRead[];
  trends: readonly TrendNote[];
  news: readonly NewsResult[];
  plannedTopics: readonly string[];
  wish: string | null;
}): ReportMaterial {
  const sources: KeyedSource[] = [];
  const counts = new Map<string, number>();
  const add = (prefix: string, source: Omit<KeyedSource, 'key'>) => {
    const number = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, number);
    const key = `${prefix}${number}`;
    sources.push({ ...source, key, label: shorten(source.label, 90) });
    return key;
  };
  const ours: string[] = [];
  const others: string[] = [];
  const facts: string[] = [];

  const numbers: ReportNumbers = {
    days,
    accounts: accounts
      .filter((account) => account.numbers)
      .slice(0, MAX.accounts)
      .map(({ handle, isOurs, numbers: values }) => ({ handle, isOurs, numbers: values })),
  };
  const numberLines = numbers.accounts.map(numbersLine);
  if (numberLines.length > 0) {
    add('A', { label: `Numbers of the last ${days} days`, url: null, side: 'both' });
    facts.push(...numberLines);
  }

  const ownLines = own.slice(0, MAX.own).map((post) => {
    const key = add('O', {
      label: `Our post: ${oneLine(post.caption).slice(0, 60) || post.kind}`,
      url: post.url,
      side: 'ours',
    });
    ours.push(post.caption);
    const line = `${post.kind} on ${quote(post.channel, 40)} | ${post.when} | ${post.numbers}`;
    facts.push(line);
    const rank = { best: 'did best', least: 'did worst', recent: 'recent' }[post.rank];
    return `${key} | ${rank} | ${line} | "${quote(post.caption, 220)}"`;
  });

  const reelBlocks = reels.slice(0, MAX.reels).map((reel) => {
    const key = add('R', {
      label: `Reel: ${reel.title}`,
      url: reel.link,
      side: reel.isOurs ? 'ours' : 'others',
    });
    const text = reelText(reel);
    (reel.isOurs ? ours : others).push(text);
    return `<reel id="${key}" of="${reel.isOurs ? 'our client' : 'someone else'}">\n${text}\n</reel>`;
  });

  const rivals = accounts.filter((account) => !account.isOurs);
  const rivalPosts = rivals
    .flatMap(({ handle, top }) => top.map((post: ComparePost) => ({ handle, post })))
    .slice(0, MAX.rivalPosts)
    .map(({ handle, post }) => {
      const key = add('I', { label: `Post of ${handle}`, url: post.link, side: 'others' });
      const text = post.text ?? '';
      others.push(text);
      const likes = post.likes === null ? 'likes hidden' : `${post.likes} likes`;
      const line = `${post.kind} | ${post.date.slice(0, 10)} | ${likes}, ${post.comments} comments`;
      facts.push(line);
      return `${key} | ${quote(handle, 60)} | ${line} | "${quote(text, 300)}"`;
    });

  const trendLines = trends.slice(0, MAX.trends).map((trend) => {
    const key = add('T', { label: trend.title, url: trend.url, side: 'others' });
    others.push(trend.title);
    return `${key} | ${quote(trend.source, 60)} | "${quote(trend.title, 180)}"`;
  });
  const newsLines = news.flatMap(({ topic, items }) =>
    items.map((item) => {
      const key = add('N', { label: `${item.site}: ${item.title}`, url: item.url, side: 'others' });
      others.push(item.title);
      const date = item.date ?? 'no date';
      return `${key} | ${quote(topic, 60)} | ${quote(item.site, 60)} | ${date} | "${quote(item.title, 200)}"`;
    })
  );
  const topicLines = plannedTopics
    .slice(0, MAX.topics)
    .map((topic) => `- ${quote(topic, 90)}`)
    .join('\n');

  const block = (tag: string, lines: readonly string[]) =>
    lines.length > 0 ? [`<${tag}>\n${lines.join('\n')}\n</${tag}>`] : [];
  const lists = [
    ...block('numbers', numberLines.length > 0 ? [`id ${NUMBERS_KEY}`, ...numberLines] : []),
    ...block('own_posts', ownLines),
    ...reelBlocks,
    ...block('competitor_posts', rivalPosts),
    ...block('trends', trendLines),
    ...block('news', newsLines),
  ];
  const room =
    INPUT_BUDGET - OVERHEAD - topicLines.length - lists.reduce((sum, text) => sum + text.length, 0);

  const pages = [
    ...(ownSite ? [{ site: ownSite, isOurs: true }] : []),
    ...sites.map((site) => ({ site, isOurs: false })),
  ].flatMap(({ site, isOurs }) => site.pages.map((page) => ({ site, isOurs, page })));
  const bodies = pages.map(({ page }) => pageText(page));
  const wanted = bodies.reduce((sum, body) => sum + body.length + 100, 0);
  const given = texts.reduce((sum, { text }) => sum + text.length + 250, 0);
  // What one of the two does not need goes to the other.
  const forTexts = Math.min(given, Math.max(room * SOURCE_SHARE, room - wanted));
  const forPages = Math.max(0, room - forTexts);

  const hostOf = (url: string | null) => (url && URL.canParse(url) ? new URL(url).hostname : null);
  const ownHost = hostOf(ownSite?.url ?? null);
  const plainTexts = texts.map(({ text }) => text.replace(/[<>]/g, ' ').trim());
  const cutTexts = fairCut(plainTexts, forTexts - texts.length * 250);
  const dataBlocks = texts.map((source, index) => {
    const key = add('C', { label: source.title, url: source.url, side: 'ours' });
    // A saved web page can be anybody's; a note or a file is what the team says about the client.
    const isForeign = source.kind === 'LINK' && (!ownHost || hostOf(source.url) !== ownHost);
    (isForeign ? others : ours).push(cutTexts[index]);
    return `<client_data id="${key}" kind="${source.kind.toLowerCase()}" title="${quote(source.title, 120)}">\n${cutTexts[index]}\n</client_data>`;
  });
  const cutPages = fairCut(bodies, forPages - pages.length * 200);
  const pageBlocks = pages.map(({ site, isOurs, page }, index) => {
    const key = add('P', {
      label: `${site.name}: ${page.title ?? new URL(page.url).pathname}`,
      url: page.url,
      side: isOurs ? 'ours' : 'others',
    });
    (isOurs ? ours : others).push(cutPages[index]);
    return `<page id="${key}" of="${isOurs ? 'our client' : quote(site.name, 80)}">\n${cutPages[index]}\n</page>`;
  });

  const siteRead = (site: SiteRead) => {
    const isCut = pages.some(
      (item, index) => item.site === site && cutPages[index].length < bodies[index].length
    );
    return {
      label: `${site.name}: ${count(site.pages.length, 'page')}`,
      note: [site.note, isCut ? FIRST_PART : null].filter(Boolean).join(' ') || null,
    };
  };
  const isRanked = own.some((post) => post.rank !== 'recent');
  const ownHandles = new Set(accounts.filter((item) => item.isOurs).map((item) => item.handle));
  const read: ResearchReport['read'] = [
    ...texts.map((source, index) => ({
      label: `Client data: ${shorten(source.title, 80)}`,
      note: source.isCut || cutTexts[index].length < plainTexts[index].length ? FIRST_PART : null,
    })),
    ...(own.length > 0
      ? [
          {
            label: `The ${isRanked ? 'best and weakest' : 'newest'} of our own ${count(Math.max(ownCount, own.length), 'post')} of the last ${days} days: ${ownLines.length}`,
            note: isRanked ? null : 'Too few posts with numbers to say which did best.',
          },
        ]
      : []),
    ...(ownSite ? [siteRead(ownSite)] : []),
    ...reels
      .slice(0, MAX.reels)
      .map((reel) => ({ label: `Reel: ${shorten(reel.title, 80)}`, note: null })),
    ...rivals.map((account) => ({ label: account.handle, note: account.problem })),
    ...sites.map(siteRead),
    ...(trendLines.length > 0 ? [{ label: `Trends: ${trendLines.length}`, note: null }] : []),
    ...news.map(({ topic, items, note }) => ({
      label: `News about "${topic}": ${count(items.length, 'title')}`,
      note,
    })),
  ];

  return {
    sources,
    read,
    numbers,
    // Texts are cut by length, which can split an emoji; AI services refuse a request with half of one.
    input: [
      `Our client: ${quote(clientName, 100)}`,
      `Today: ${today}`,
      ...(wish ? [`What the team wants to know: "${quote(wish, 500)}"`] : []),
      ...dataBlocks,
      ...lists,
      ...pageBlocks,
      `<planned_topics>\n${topicLines || '(none)'}\n</planned_topics>`,
    ]
      .join('\n\n')
      .toWellFormed(),
    ourText: ours.join('\n').toWellFormed(),
    otherText: others.join('\n').toWellFormed(),
    factsText: [...facts, today, `${days} days`].join('\n'),
    otherNames: [
      ...new Set([
        ...rivals.map((account) => account.handle),
        ...reels.flatMap((reel) =>
          reel.isOurs || !reel.handle || ownHandles.has(reel.handle) ? [] : [reel.handle]
        ),
        ...sites.flatMap((site) => [site.name, hostLabel(site.url) ?? site.name]),
      ]),
    ],
  };
}
