import { changeText, dayMonth, formatValue, shortDay, weekday } from '../../lib/period-report-text';
import type {
  PeriodReportKind,
  ReportFacts,
  ReportFormat,
  ReportLines,
  ReportRow,
  ReportTable,
} from '../../types/period-report';
import { shiftDay } from './growth-metrics';

/**
 * Turns saved numbers into the daily and the weekly client report. Pure: no database, no AI. Every
 * sentence is built from a number in the input, so nothing here can be made up. What is not known
 * is left out for the client and said to the team in `teamNotes`.
 */

export interface PeriodNumbers {
  sales: number | null;
  orders: number | null;
  sessions: number | null;
  spend: number | null;
  adPurchases: number | null;
  adRevenue: number | null;
  leads: number | null;
}

export interface CampaignNumbers {
  id: string;
  name: string;
  objective: string | null;
  spend: number;
  purchases: number;
  revenue: number;
  leads: number;
}

export interface PostNumbers {
  provider: string;
  /** Day in the workspace's time zone. */
  day: string;
  text: string;
  likes: number | null;
  comments: number | null;
}

export interface PlannedPost {
  day: string;
  /** "7:30 PM"; null when only the day is planned. */
  time: string | null;
  text: string;
  format: string | null;
}

export interface ReportInput {
  kind: PeriodReportKind;
  /** First and last day of the report, YYYY-MM-DD. */
  from: string;
  to: string;
  currency: string;
  /** False: sales and ad spend are in different currencies, so they are never divided. */
  sameCurrency: boolean;
  /** Currency of the ad accounts; null when they differ. */
  adCurrency: string | null;
  hasStore: boolean;
  hasAds: boolean;
  /** Which ad sources `spend` and `leads` come from. Campaigns are only known for Meta. */
  hasMetaAds: boolean;
  hasGoogleAds: boolean;
  /** Google Analytics can still add visits to the last day. */
  visitsStillCounting: boolean;
  /** daily: the day, the day before, the same weekday a week earlier. weekly: this week, last week. */
  periods: PeriodNumbers[];
  /** This month up to `to`, and the same days of the month before. */
  month: {
    now: PeriodNumbers;
    before: PeriodNumbers;
    nowFrom: string;
    beforeFrom: string;
    beforeTo: string;
  } | null;
  /** weekly: per day of this week and of the week before. */
  days: {
    now: (PeriodNumbers & { day: string })[];
    before: (PeriodNumbers & { day: string })[];
  } | null;
  campaigns: { now: CampaignNumbers[]; before: CampaignNumbers[] };
  posts: PostNumbers[];
  planned: PlannedPost[];
  improved: string[];
  pendingAds: number;
  waitingForClient: number;
  /** Products that sell and whose stock is zero or below. */
  emptyStock: { name: string; quantity: number }[];
  /** Said to the team as they are. */
  teamNotes: string[];
}

export interface BuiltReport {
  headline: string;
  facts: ReportFacts;
  lines: ReportLines;
  teamNotes: string[];
}

type Mode = 'sales' | 'leads' | 'visits';

/** A campaign below this share of the spend is too small to judge. */
const MIN_SHARE = 0.1;
/** Objectives that buy clicks or likes, not orders or leads. */
const CLICK_OBJECTIVE = /CLICK|TRAFFIC|ENGAGEMENT|AWARENESS|REACH|VIDEO/i;

const divide = (a: number | null, b: number | null): number | null =>
  a === null || !b || b <= 0 ? null : a / b;
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const allOf = (n: number, one: string) => (n === 1 ? `the only ${one}` : `all ${plural(n, one)}`);
const sum = <T>(rows: T[], pick: (row: T) => number) => rows.reduce((n, row) => n + pick(row), 0);
/** At most `max` characters, never cut inside an emoji: half of one cannot be saved. */
export function cutText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}
const tidy = (name: string) => cutText(name.replace(/\s+/g, ' ').trim(), 80);
/** What one line of a report may hold, also after a person edits it. */
export const MAX_LINE = 500;

/** "₹1", "$1" */
const oneOf = (currency: string) => formatValue(1, 'money', currency);

/** First line of a caption without hashtags, short enough for one line on a phone. */
export function shortCaption(text: string, max = 60): string {
  const line =
    text
      .replace(/<[^>]+>/g, ' ')
      .split('\n')
      .map((part) =>
        part
          .replace(/#[^\s#]+/g, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .find(Boolean) ?? '';
  if (line.length <= max) return line;
  const cut = cutText(line, max);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max / 2 ? space : max).replace(/[,.;:\s]+$/, '')}…`;
}

function modeOf(input: ReportInput): Mode {
  if (input.hasStore) return 'sales';
  const leads = input.periods.some((period) => (period.leads ?? 0) > 0);
  const leadAds = [...input.campaigns.now, ...input.campaigns.before].some((campaign) =>
    /LEAD/i.test(campaign.objective ?? '')
  );
  return leads || leadAds ? 'leads' : 'visits';
}

function rowsFor(input: ReportInput, mode: Mode, periods: PeriodNumbers[]): ReportRow[] {
  const row = (
    label: string,
    format: ReportFormat,
    pick: (period: PeriodNumbers) => number | null
  ): ReportRow => ({ label, format, values: periods.map(pick) });
  const rows: ReportRow[] = [];
  if (mode === 'sales') {
    rows.push(
      row('Sales', 'money', (p) => p.sales),
      row('Orders', 'count', (p) => p.orders),
      row('Average order', 'money', (p) => divide(p.sales, p.orders)),
      row('Store visits', 'count', (p) => p.sessions)
    );
  }
  if (mode === 'leads') rows.push(row('Leads', 'count', (p) => p.leads));
  if (input.hasAds && (mode !== 'sales' || input.sameCurrency)) {
    rows.push(row('Ad spend', 'money', (p) => p.spend));
    if (mode === 'sales') {
      rows.push(
        row(`Sales per ${oneOf(input.currency)} of ads`, 'ratio', (p) => divide(p.sales, p.spend))
      );
    }
    if (mode === 'leads') {
      rows.push(row('Cost per lead', 'money', (p) => divide(p.spend, p.leads)));
    }
  }
  if (mode !== 'sales') rows.push(row('Website visits', 'count', (p) => p.sessions));
  // A row without a number for the report's own period says nothing to the client.
  return rows.filter(({ values }) => values[0] !== null);
}

function headlineFor(input: ReportInput, mode: Mode): string {
  const [now, before] = input.periods;
  const daily = input.kind === 'daily';
  const day = weekday(input.to);
  const dayBefore = weekday(shiftDay(input.to, -1));
  const money = (value: number) => formatValue(value, 'money', input.currency);

  if (mode === 'sales' && now.sales !== null && now.orders !== null) {
    if (daily) {
      const than = before.orders === null ? '' : ` ${dayBefore} had ${before.orders}.`;
      return now.orders === 0
        ? `No orders came in on ${day}.${than}`
        : `Sales were ${money(now.sales)} from ${plural(now.orders, 'order')}.${than}`;
    }
    if (now.orders === 0) return 'No orders came in this week.';
    const change = changeText(now.sales, before.sales);
    if (!change || before.sales === null) {
      return `Sales were ${money(now.sales)} this week from ${plural(now.orders, 'order')}.`;
    }
    if (change === '0%') {
      return `Sales were ${money(now.sales)} this week, about the same as last week.`;
    }
    return `Sales were ${money(now.sales)} this week, ${change.startsWith('+') ? 'up' : 'down'} ${change.slice(1)} from ${money(before.sales)}.`;
  }

  if (mode === 'leads' && now.leads !== null) {
    const when = daily ? `on ${day}` : 'this week';
    const than =
      before.leads === null ? '' : ` ${daily ? dayBefore : 'The week before'} had ${before.leads}.`;
    if (now.leads === 0) return `No leads came in ${when}.${than}`;
    const cost = divide(now.spend, now.leads);
    return `${plural(now.leads, 'lead')} came in ${when}${cost === null ? '' : ` at ${money(cost)} each`}.${than}`;
  }

  if (now.sessions !== null) {
    return `${plural(now.sessions, 'visit')} to the website ${daily ? `on ${day}` : 'this week'}.`;
  }
  return daily ? `What happened on ${day}.` : 'What happened this week.';
}

const isClickAd = (campaign: CampaignNumbers) =>
  CLICK_OBJECTIVE.test(campaign.objective ?? '') && !campaign.purchases && !campaign.leads;

function adsOfTheDay(input: ReportInput, mode: Mode, money: (value: number) => string): string[] {
  const campaigns = input.campaigns.now.filter((campaign) => campaign.spend > 0);
  const [now] = input.periods;
  const lines: string[] = [];
  const results = (campaign: CampaignNumbers) =>
    mode === 'leads' ? campaign.leads : campaign.purchases;
  if (mode !== 'leads' && now.adPurchases && now.adRevenue !== null) {
    const spent = sum(campaigns, (campaign) => campaign.spend);
    const each = now.spend === null ? null : divide(spent, now.adPurchases);
    lines.push(
      `Meta counts ${plural(now.adPurchases, 'purchase')} worth ${money(now.adRevenue)} from the ads${each === null ? '' : `, at ${money(each)} each`}.`
    );
  }
  const good = campaigns
    .filter((campaign) => results(campaign) > 0)
    .sort((a, b) => results(b) - results(a) || a.spend - b.spend);
  for (const campaign of good.slice(0, 3)) {
    lines.push(
      mode === 'leads'
        ? `${tidy(campaign.name)}: ${money(campaign.spend)} spent, ${plural(campaign.leads, 'lead')}.`
        : `${tidy(campaign.name)}: ${money(campaign.spend)} spent, ${plural(campaign.purchases, 'purchase')} worth ${money(campaign.revenue)}.`
    );
  }
  const none = campaigns
    .filter((campaign) => results(campaign) === 0 && !isClickAd(campaign))
    .sort((a, b) => b.spend - a.spend);
  if (none.length > 0) {
    const names = none.slice(0, 2).map((campaign) => tidy(campaign.name));
    const more = none.length - names.length;
    lines.push(
      `No ${mode === 'leads' ? 'lead' : 'purchase'} on ${weekday(input.to)} from ${names.join(' and ')}${more > 0 ? ` and ${more} more` : ''}: ${money(sum(none, (campaign) => campaign.spend))} spent.`
    );
  }
  return lines;
}

/**
 * The best and the weakest campaigns of the week, each with the number behind it. Only a campaign
 * that did at least as well as the average is named as one that worked.
 */
function campaignFindings(input: ReportInput, mode: Mode, money: (value: number) => string) {
  const worked: string[] = [];
  const notWorked: string[] = [];
  const all = input.campaigns.now.filter((campaign) => campaign.spend > 0);
  const real = all.filter((campaign) => !isClickAd(campaign));
  const spent = sum(all, (campaign) => campaign.spend);
  const realSpent = sum(real, (campaign) => campaign.spend);
  const earlier = new Map(input.campaigns.before.map((campaign) => [campaign.id, campaign]));
  const adCurrency = input.adCurrency ?? input.currency;
  const perOne = (value: number) => formatValue(value, 'ratio', adCurrency);
  const bigEnough = (campaign: CampaignNumbers) => campaign.spend >= spent * MIN_SHARE;

  if (mode === 'leads') {
    const total = sum(real, (campaign) => campaign.leads);
    const average = total ? realSpent / total : 0;
    const costs = (campaign: CampaignNumbers) => campaign.spend / campaign.leads;
    const best = real
      .filter((campaign) => campaign.leads > 0 && costs(campaign) <= average)
      .sort((a, b) => b.leads - a.leads || a.spend - b.spend)[0];
    // Google's leads have no campaign here, so the total is only Meta's.
    const from = input.hasGoogleAds ? ' from Meta' : '';
    if (best) {
      worked.push(
        `${tidy(best.name)}: ${best.leads === total ? allOf(total, 'lead') : `${best.leads} of the ${total} leads`}${from}, at ${money(costs(best))} each.`
      );
    }
    for (const campaign of real
      .filter((row) => row !== best && bigEnough(row))
      .sort((a, b) => b.spend - a.spend)) {
      if (campaign.leads === 0) {
        notWorked.push(`${tidy(campaign.name)}: ${money(campaign.spend)} spent, no lead.`);
      } else if (costs(campaign) > average * 1.5) {
        notWorked.push(
          `${tidy(campaign.name)}: ${plural(campaign.leads, 'lead')} at ${money(costs(campaign))} each, against ${money(average)} on average.`
        );
      }
    }
  } else {
    const total = sum(real, (campaign) => campaign.purchases);
    const back = (campaign: CampaignNumbers) => campaign.revenue / campaign.spend;
    const average = realSpent ? sum(real, (campaign) => campaign.revenue) / realSpent : 0;
    const best = real
      .filter((row) => row.purchases > 0 && back(row) >= Math.max(1, average))
      .sort((a, b) => b.purchases - a.purchases || a.spend - b.spend)[0];
    const then = (campaign: CampaignNumbers) => {
      const old = earlier.get(campaign.id);
      return old && old.spend > 0 ? back(old) : null;
    };
    if (best) {
      const old = then(best);
      const moved =
        old === null || Math.abs(back(best) - old) < 0.05
          ? ''
          : `, ${back(best) > old ? 'up' : 'down'} from ${perOne(old)} last week`;
      worked.push(
        `${tidy(best.name)}: ${best.purchases === total ? allOf(total, 'purchase') : `${best.purchases} of the ${total} purchases`} Meta counts, for ${money(best.spend)}. It brought back ${perOne(back(best))} for every ${oneOf(adCurrency)} spent${moved}.`
      );
    }
    for (const campaign of real
      .filter((row) => row !== best && bigEnough(row))
      .sort((a, b) => back(a) - back(b) || b.spend - a.spend)) {
      const old = then(campaign);
      if (campaign.purchases === 0) {
        notWorked.push(`${tidy(campaign.name)}: ${money(campaign.spend)} spent, no purchase.`);
      } else if (campaign.revenue > 0 && back(campaign) < 1) {
        notWorked.push(
          `${tidy(campaign.name)}: it brought back ${perOne(back(campaign))} for every ${oneOf(adCurrency)} spent.`
        );
      } else if (back(campaign) < average && old !== null && back(campaign) < old) {
        notWorked.push(
          `${tidy(campaign.name)}: it brought back ${perOne(back(campaign))} for every ${oneOf(adCurrency)} spent, down from ${perOne(old)} last week.`
        );
      }
    }
  }
  return { worked: worked.slice(0, 2), notWorked: notWorked.slice(0, 3) };
}

/** Campaigns that buy clicks or likes: the client did not ask them for orders, so only the team reads it. */
function clickAdsNote(input: ReportInput, mode: Mode, money: (value: number) => string) {
  const ads = input.campaigns.now.filter((campaign) => campaign.spend > 0 && isClickAd(campaign));
  if (ads.length === 0) return [];
  const names = ads.slice(0, 5).map((ad) => `${tidy(ad.name)} (${money(ad.spend)})`);
  const more = ads.length - names.length;
  return [
    `Campaigns for clicks or likes: ${names.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Meta counts no ${mode === 'leads' ? 'lead' : 'purchase'} from ${ads.length === 1 ? 'it' : 'them'}.`,
  ];
}

/**
 * One entry per post: the same caption on Facebook and Instagram is one post, shown for Instagram.
 * The same caption twice on one channel, or two posts without a caption, stay two posts.
 */
function distinctPosts(posts: PostNumbers[]): PostNumbers[] {
  const seen = new Map<string, PostNumbers>();
  const counts = new Map<string, number>();
  for (const post of posts) {
    const caption = `${post.day}|${shortCaption(post.text).toLowerCase()}`;
    const nth = (counts.get(`${post.provider}|${caption}`) ?? 0) + 1;
    counts.set(`${post.provider}|${caption}`, nth);
    const key = `${caption}|${nth}`;
    const known = seen.get(key);
    if (!known || (known.provider !== 'instagram' && post.provider === 'instagram')) {
      seen.set(key, post);
    }
  }
  return [...seen.values()];
}

const PROVIDER_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  'linkedin-page': 'LinkedIn',
  youtube: 'YouTube',
};
const reactions = (post: PostNumbers) => (post.likes ?? 0) + (post.comments ?? 0);
const reactionText = (post: PostNumbers) =>
  [
    post.likes === null ? null : plural(post.likes, 'like'),
    post.comments === null ? null : plural(post.comments, 'comment'),
  ]
    .filter(Boolean)
    .join(' and ');

function postLine(post: PostNumbers): string {
  const where = PROVIDER_NAMES[post.provider];
  const numbers = reactionText(post);
  return `"${shortCaption(post.text) || 'Post without a caption'}"${where ? ` on ${where}` : ''}${numbers ? `: ${numbers} so far` : ''}.`;
}

function plannedLine(kind: PeriodReportKind, post: PlannedPost): string {
  const caption = `"${shortCaption(post.text)}"`;
  if (kind === 'daily') return `${post.time ? `${post.time}: ` : ''}${caption}`;
  return `${shortDay(post.day)}${post.time ? `, ${post.time}` : ''}: ${post.format ? `${post.format}, ` : ''}${caption}`;
}

function sourceLine(input: ReportInput, mode: Mode): string {
  const parts: string[] = [];
  const [now] = input.periods;
  if (mode === 'sales' && now.sales !== null) {
    parts.push(
      `${now.sessions === null ? 'Sales and orders' : 'Sales, orders and visits'}: Shopify, without cancelled orders.`
    );
  }
  const ads = [
    ...(input.hasMetaAds ? ['Meta'] : []),
    ...(input.hasGoogleAds ? ['Google Ads'] : []),
  ].join(' and ');
  const shown = [
    ...(mode === 'leads' && now.leads !== null ? ['leads'] : []),
    ...(now.spend === null ? [] : ['ad spend']),
  ].join(' and ');
  if (ads && shown) parts.push(`${shown[0].toUpperCase()}${shown.slice(1)}: ${ads}.`);
  if (mode !== 'sales' && input.periods[0].sessions !== null) {
    parts.push(`Visits: Google Analytics${input.visitsStillCounting ? ', still counting' : ''}.`);
  }
  return parts.join(' ');
}

export function buildPeriodReport(input: ReportInput): BuiltReport {
  const { kind, to } = input;
  const mode = modeOf(input);
  const daily = kind === 'daily';
  const adMoney = (value: number) =>
    formatValue(value, 'money', input.adCurrency ?? input.currency);

  const table: ReportTable = {
    columns: daily
      ? [shortDay(to), shortDay(shiftDay(to, -1)), shortDay(shiftDay(to, -7))]
      : ['This week', 'Last week'],
    rows: rowsFor(input, mode, input.periods),
    change: !daily,
  };
  const label = mode === 'sales' ? 'Sales' : mode === 'leads' ? 'Leads' : 'Website visits';
  const pick = (row: PeriodNumbers | undefined) =>
    !row ? null : mode === 'sales' ? row.sales : mode === 'leads' ? row.leads : row.sessions;
  const facts: ReportFacts = {
    currency: mode === 'sales' ? input.currency : (input.adCurrency ?? input.currency),
    table,
    days: input.days?.now.some((day) => pick(day) !== null)
      ? {
          label,
          format: mode === 'sales' ? 'money' : 'count',
          days: input.days.now.map((day, i) => ({
            day: day.day,
            now: pick(day),
            before: pick(input.days?.before[i]),
          })),
        }
      : null,
    month: input.month
      ? {
          columns: [
            `${dayMonth(input.month.nowFrom)} to ${dayMonth(to)}`,
            `${dayMonth(input.month.beforeFrom)} to ${dayMonth(input.month.beforeTo)}`,
          ],
          rows: rowsFor(input, mode, [input.month.now, input.month.before]).filter(
            ({ values }) => values[1] !== null
          ),
          change: true,
        }
      : null,
    source: sourceLine(input, mode),
  };
  if (facts.month?.rows.length === 0) facts.month = null;

  const posts = distinctPosts(input.posts);
  const lines: ReportLines = {
    ads: [],
    posts: [],
    worked: [],
    notWorked: [],
    improved: input.improved,
    next: input.planned.slice(0, daily ? 4 : 10).map((post) => plannedLine(kind, post)),
    needs: [],
  };
  // With accounts in two currencies there is no one amount to name, and ads that only bring visits
  // cannot be judged by orders or leads.
  const adsReadable = input.hasMetaAds && input.adCurrency !== null && mode !== 'visits';
  if (daily) {
    if (adsReadable) lines.ads = adsOfTheDay(input, mode, adMoney);
    lines.posts = posts.slice(0, 4).map(postLine);
  } else {
    if (adsReadable) {
      const found = campaignFindings(input, mode, adMoney);
      lines.worked.push(...found.worked);
      lines.notWorked.push(...found.notWorked);
    }
    const best = [...posts].sort((a, b) => reactions(b) - reactions(a))[0];
    if (posts.length > 1 && best && reactions(best) > 0) {
      lines.worked.push(
        `Best of ${posts.length} posts, ${dayMonth(best.day)}: "${shortCaption(best.text) || 'Post without a caption'}" with ${reactionText(best)}.`
      );
    }
    if (input.pendingAds > 0) {
      lines.needs.push(
        `${plural(input.pendingAds, 'new ad is', 'new ads are')} waiting for your approval.`
      );
    }
    if (input.emptyStock.length > 0) {
      const names = input.emptyStock.slice(0, 3).map((item) => `${item.name} (${item.quantity})`);
      const more = input.emptyStock.length - names.length;
      lines.needs.push(
        `Stock is zero or below on items that are selling: ${names.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Please check the stock.`
      );
    }
  }
  if (input.waitingForClient > 0) {
    lines.needs.push(
      `${plural(input.waitingForClient, 'post is', 'posts are')} waiting for your approval.`
    );
  }

  const teamNotes = [
    ...input.teamNotes,
    ...(adsReadable ? clickAdsNote(input, mode, adMoney) : []),
  ];
  if (input.improved.length === 0) {
    teamNotes.push(
      'The change log is empty for these dates, so "What we improved" is left out. Add a line for every ad or store change.'
    );
  }
  if (posts.length === 0) {
    teamNotes.push(
      daily ? `No post went out on ${weekday(to)}.` : 'No post went out in this week.'
    );
  }
  if (input.planned.length === 0) {
    teamNotes.push(
      daily
        ? `Nothing is scheduled for ${weekday(shiftDay(to, 1))}.`
        : 'Nothing is planned for the week after it yet.'
    );
  }
  return {
    headline: cutText(headlineFor(input, mode), MAX_LINE),
    facts,
    lines: Object.fromEntries(
      Object.entries(lines).map(([key, texts]) => [
        key,
        texts.map((line: string) => cutText(line, MAX_LINE)),
      ])
    ) as ReportLines,
    teamNotes,
  };
}

/** Dates of a report: the day itself, or the Monday to Sunday that holds `day`. */
export function reportRange(kind: PeriodReportKind, day: string): { from: string; to: string } {
  if (kind === 'daily') return { from: day, to: day };
  const back = (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  const from = shiftDay(day, -back);
  return { from, to: shiftDay(from, 6) };
}

/** The last day, or the last full week, that is over on `today`. */
export function lastFinished(kind: PeriodReportKind, today: string): { from: string; to: string } {
  if (kind === 'daily') return reportRange('daily', shiftDay(today, -1));
  return reportRange('weekly', shiftDay(today, -7));
}

/** The month of `to` up to that day, and the same number of days of the month before. */
export function monthRanges(to: string): { nowFrom: string; beforeFrom: string; beforeTo: string } {
  const [year, month, day] = to.split('-').map(Number);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const lastOfBefore = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  return {
    nowFrom: `${to.slice(0, 8)}01`,
    beforeFrom: iso(new Date(Date.UTC(year, month - 2, 1))),
    beforeTo: iso(new Date(Date.UTC(year, month - 2, Math.min(day, lastOfBefore)))),
  };
}
