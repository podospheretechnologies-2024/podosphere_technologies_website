/**
 * The guide "Disha": what every page is for and how the everyday jobs are done. Words only. The
 * guide has links to pages of this app and never does anything by itself. Client-safe.
 */
import type { GuideEntry, GuideLanguage } from '../types/guide';
import { findActiveNavItem, socialNavGroups, visibleNavGroups } from './app-nav';
import { GUIDE_JOBS } from './guide-jobs';
import { GUIDE_PAGES } from './guide-pages';

export const GUIDE_API_ROUTE = '/api/social/guide';
export const GUIDE_NAME = 'Disha';

export const GUIDE_LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hinglish' },
] as const satisfies readonly { value: GuideLanguage; label: string }[];

export const GUIDE_LIMITS = {
  question: 300,
  /** Characters of an answer of the AI. */
  answer: 400,
  /** Entries under an answer. */
  entries: 3,
  /** Free questions per person in `askWindowSeconds`. */
  asks: 20,
  askWindowSeconds: 60 * 60,
} as const;

export const GUIDE_ENTRIES: readonly GuideEntry[] = [...GUIDE_PAGES, ...GUIDE_JOBS];

const navItems = new Map(
  socialNavGroups.flatMap((group) =>
    group.items.map((item) => [item.key, { item, group }] as const)
  )
);

type Role = 'OWNER' | 'ADMIN' | 'MEMBER';

/** Only entries of pages this person may open. */
export function visibleGuideEntries(role: Role, canViewAds = false): GuideEntry[] {
  const keys = new Set(
    visibleNavGroups(role, canViewAds).flatMap((group) => group.items.map(({ key }) => key))
  );
  return GUIDE_ENTRIES.filter(
    (entry) => keys.has(entry.nav) && (role !== 'MEMBER' || !entry.adminOnly)
  );
}

/**
 * The right on a client a member needs for a job, where the page has no button without it.
 * 'publish' = without that right it still works, as a draft.
 */
const RIGHTS: Record<string, 'draft' | 'publish'> = {
  'schedule-post': 'publish',
  'repeat-post': 'publish',
  'upload-reel': 'publish',
  'import-csv': 'publish',
  'change-post': 'draft',
  'music-subtitles': 'draft',
  'caption-ai': 'draft',
  documents: 'draft',
  'hashtags-signatures': 'draft',
  'weekly-plan': 'draft',
  'brand-kit': 'draft',
  'ai-picture': 'draft',
  'ai-video': 'draft',
  'use-ai-team': 'draft',
  'client-data': 'draft',
  'add-competitor': 'draft',
  'reel-like-this': 'draft',
  'follow-reels': 'draft',
  'add-creator': 'draft',
  'make-product-post': 'draft',
  'review-card': 'draft',
  'make-bio-page': 'draft',
};

export const guideRight = (id: string): 'draft' | 'publish' | null => RIGHTS[id] ?? null;

/** What "Open …" is called: the tab, or the name in the menu. */
export function guidePlace(entry: GuideEntry): string {
  return entry.place ?? navItems.get(entry.nav)?.item.label ?? entry.nav;
}

/** "Social, Calendar": where a page stands in the menu. */
export function guideMenuPath(nav: string): string {
  const found = navItems.get(nav);
  if (!found) return '';
  return found.group.label ? `${found.group.label}, ${found.item.label}` : found.item.label;
}

/** The entry about the page in the address: its own tab when there is one, else the menu item. */
export function guidePageEntry(
  entries: readonly GuideEntry[],
  pathname: string,
  params: { get(name: string): string | null }
): GuideEntry | null {
  const pages = entries.filter((entry) => entry.isPage);
  const tab = params.get('tab');
  const onTab = tab && pages.find((entry) => entry.href === `${pathname}?tab=${tab}`);
  if (onTab) return onTab;
  const nav = findActiveNavItem(pathname, params)?.key;
  return pages.find((entry) => entry.nav === nav && !entry.place) ?? null;
}

const GENERAL_QUESTIONS = [
  'schedule-post',
  'add-client',
  'connect-instagram',
  'daily-weekly-report',
  'inbox-reply',
  'ai-key',
] as const;

/** Ready questions per menu item, most useful first. */
const QUESTIONS: Record<string, readonly string[]> = {
  overview: [
    'schedule-post',
    'add-client',
    'connect-instagram',
    'switch-client',
    'invite-member',
    'theme',
  ],
  insights: ['best-time', 'ads-numbers', 'connect-ga4', 'shopify-connect', 'daily-weekly-report'],
  reports: ['monthly-pdf', 'daily-weekly-report', 'client-login', 'ads-numbers'],
  'growth-reports': ['daily-weekly-report', 'monthly-pdf', 'shopify-connect', 'connect-ga4'],
  'meta-ads': ['ads-numbers', 'connect-ads', 'work-leads', 'whatsapp-new-leads'],
  'google-ads': ['ads-numbers', 'connect-ads', 'connect-ga4', 'work-leads'],
  analytics: ['best-time', 'add-competitor', 'reconnect-account', 'follow-reels', 'monthly-pdf'],
  calendar: [
    'schedule-post',
    'find-drafts',
    'send-for-approval',
    'upload-reel',
    'caption-ai',
    'failed-post',
  ],
  'ai-team': ['use-ai-team', 'ai-key', 'send-for-approval', 'ai-cost', 'page-research'],
  research: [
    'client-data',
    'add-competitor',
    'reel-like-this',
    'use-ai-team',
    'brand-kit',
    'ai-key',
  ],
  trends: ['follow-reels', 'add-competitor', 'schedule-post', 'page-research'],
  inbox: ['inbox-reply', 'auto-reply', 'saved-replies', 'website-chat', 'whatsapp-keyword'],
  'client-chat': ['send-for-approval', 'client-login', 'documents', 'portal-tabs'],
  media: ['upload-reel', 'ai-picture', 'ai-video', 'music-subtitles'],
  ai: ['brand-kit', 'ai-key', 'weekly-plan', 'caption-ai', 'ai-picture', 'ai-video'],
  whatsapp: [
    'whatsapp-connect',
    'whatsapp-broadcast',
    'whatsapp-new-leads',
    'order-messages',
    'whatsapp-keyword',
  ],
  shopify: ['shopify-connect', 'make-product-post', 'order-messages', 'daily-weekly-report'],
  website: ['connect-ga4', 'website-chat', 'page-blogs', 'daily-weekly-report'],
  blogs: ['shopify-connect', 'page-website', 'caption-ai', 'weekly-plan'],
  clients: [
    'add-client',
    'client-login',
    'client-approves',
    'portal-tabs',
    'client-data',
    'delete-client',
  ],
  ops: ['add-client', 'monthly-pdf', 'invite-member', 'client-login'],
  leads: ['work-leads', 'whatsapp-new-leads', 'whatsapp-broadcast', 'ads-numbers'],
  growth: [
    'shopify-connect',
    'connect-ga4',
    'make-product-post',
    'add-creator',
    'review-card',
    'daily-weekly-report',
  ],
  channels: [
    'connect-instagram',
    'reconnect-account',
    'whatsapp-connect',
    'connect-ads',
    'schedule-post',
  ],
  automation: ['auto-reply', 'import-csv', 'repeat-post', 'schedule-post'],
  bio: ['make-bio-page', 'review-card', 'make-product-post', 'shopify-connect'],
  billing: ['change-plan', 'ai-cost', 'ai-key', 'invite-member'],
  api: ['ai-key', 'website-chat', 'page-automation', 'page-billing'],
  settings: ['hashtags-signatures', 'invite-member', 'member-rights', 'theme', 'ai-key'],
};

const MAX_QUESTIONS = 6;
const MIN_QUESTIONS = 4;

/** 4 to 6 ready questions for the open page, all of them for pages this person may open. */
export function guideQuestions(entries: readonly GuideEntry[], nav: string | null): GuideEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const own = (nav && QUESTIONS[nav]) || GENERAL_QUESTIONS;
  const found = own.flatMap((id) => byId.get(id) ?? []);
  for (const id of GENERAL_QUESTIONS) {
    if (found.length >= MIN_QUESTIONS) break;
    const entry = byId.get(id);
    if (entry && !found.includes(entry)) found.push(entry);
  }
  return found.slice(0, MAX_QUESTIONS);
}

/** Menu items of "Show me around", in the order of the work. */
const TOUR_NAVS = [
  'overview',
  'clients',
  'channels',
  'calendar',
  'research',
  'ai-team',
  'inbox',
  'reports',
] as const;

export function guideTourStops(entries: readonly GuideEntry[]): GuideEntry[] {
  return TOUR_NAVS.flatMap(
    (nav) => entries.find((entry) => entry.isPage && entry.nav === nav && !entry.place) ?? []
  );
}
