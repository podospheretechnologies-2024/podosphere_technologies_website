import type { LucideIcon } from 'lucide-react';
import {
  Bot,
  Briefcase,
  CalendarDays,
  ChartColumn,
  ChartPie,
  ClipboardList,
  Contact,
  CreditCard,
  FileText,
  Globe,
  Image as ImageIcon,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Link2,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  PenLine,
  Plug,
  Puzzle,
  Radar,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  Telescope,
  TrendingUp,
  Users,
} from 'lucide-react';
import { SOCIAL_BASE_PATH } from './navigation';

export interface SocialAppNavItem {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Show the persistent Channels panel next to this page. */
  showChannelsPanel?: boolean;
}

/** Tells apart menu items that open the same page with another query parameter. */
export interface SocialNavMatch {
  param: 'tab' | 'platform';
  value: string;
  /** Also the active item when the parameter is missing or no other item claims its value. */
  default?: boolean;
}

export interface SocialNavItem extends SocialAppNavItem {
  /** Page path without the query. */
  path: string;
  /** One key per page (not per item); the developer data panel is looked up with it. */
  sectionKey: string;
  match?: SocialNavMatch;
  /** Hides the entry from members. The page keeps its own check. */
  adminOnly?: boolean;
  /** Shown to a MEMBER only with the "View ads" right. */
  needsAdsView?: boolean;
}

export interface SocialNavGroup {
  key: string;
  /** No label = always open, shown without a heading. */
  label: string | null;
  items: SocialNavItem[];
}

type NavItemInput = Omit<SocialNavItem, 'path' | 'href' | 'sectionKey'> & { sectionKey?: string };

function navItem(slug: string, input: NavItemInput): SocialNavItem {
  const path = `${SOCIAL_BASE_PATH}/${slug}`;
  const { match } = input;
  return {
    ...input,
    path,
    href: match ? `${path}?${match.param}=${match.value}` : path,
    sectionKey: input.sectionKey ?? input.key,
  };
}

export const socialNavGroups: SocialNavGroup[] = [
  {
    key: 'home',
    label: null,
    items: [navItem('overview', { key: 'overview', label: 'Home', icon: LayoutDashboard })],
  },
  {
    key: 'insights',
    label: 'Insights',
    items: [
      navItem('insights', { key: 'insights', label: 'All insights', icon: ChartPie }),
      navItem('reports', { key: 'reports', label: 'Client reports', icon: FileText }),
      navItem('growth', {
        key: 'growth-reports',
        sectionKey: 'growth',
        label: 'Growth reports',
        icon: ClipboardList,
        match: { param: 'tab', value: 'reports' },
      }),
    ],
  },
  {
    key: 'ads',
    label: 'Ads',
    items: [
      navItem('ads', {
        key: 'meta-ads',
        sectionKey: 'ads',
        label: 'Meta Ads',
        icon: Megaphone,
        match: { param: 'platform', value: 'meta', default: true },
        needsAdsView: true,
      }),
      navItem('ads', {
        key: 'google-ads',
        sectionKey: 'ads',
        label: 'Google Ads',
        icon: Search,
        match: { param: 'platform', value: 'google' },
        needsAdsView: true,
      }),
    ],
  },
  {
    key: 'social',
    label: 'Social',
    items: [
      navItem('analytics', {
        key: 'analytics',
        label: 'Instagram & Facebook',
        icon: ChartColumn,
        showChannelsPanel: true,
      }),
      navItem('calendar', {
        key: 'calendar',
        label: 'Calendar',
        icon: CalendarDays,
        showChannelsPanel: true,
      }),
      navItem('ai-team', { key: 'ai-team', label: 'AI team', icon: Bot }),
      navItem('research', { key: 'research', label: 'Research', icon: Telescope }),
      navItem('trends', { key: 'trends', label: 'Trends', icon: Radar }),
      navItem('inbox', { key: 'inbox', label: 'Inbox', icon: Inbox }),
      navItem('client-chat', { key: 'client-chat', label: 'Chat', icon: MessagesSquare }),
      navItem('media', { key: 'media', label: 'Media', icon: ImageIcon }),
      navItem('ai', {
        key: 'ai',
        label: 'AI assistant',
        icon: Sparkles,
        showChannelsPanel: true,
      }),
      navItem('whatsapp', { key: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }),
    ],
  },
  {
    key: 'store',
    label: 'Store & website',
    items: [
      navItem('growth', {
        key: 'shopify',
        sectionKey: 'growth',
        label: 'Shopify sales',
        icon: ShoppingBag,
        match: { param: 'tab', value: 'performance' },
      }),
      navItem('growth', {
        key: 'website',
        sectionKey: 'growth',
        label: 'Website traffic',
        icon: Globe,
        match: { param: 'tab', value: 'website' },
      }),
      navItem('growth', {
        key: 'blogs',
        sectionKey: 'growth',
        label: 'Blogs',
        icon: PenLine,
        match: { param: 'tab', value: 'blogs' },
      }),
    ],
  },
  {
    key: 'clients',
    label: 'Clients',
    items: [
      navItem('clients', { key: 'clients', label: 'Clients', icon: Users }),
      navItem('ops', { key: 'ops', label: 'Client desk', icon: Briefcase, adminOnly: true }),
      navItem('leads', { key: 'leads', label: 'Leads', icon: Contact }),
      navItem('growth', {
        key: 'growth',
        label: 'Growth desk & tasks',
        icon: TrendingUp,
        match: { param: 'tab', value: 'today', default: true },
      }),
    ],
  },
  {
    key: 'setup',
    label: 'Setup',
    items: [
      navItem('channels', { key: 'channels', label: 'Connect accounts', icon: Puzzle }),
      navItem('automation', { key: 'automation', label: 'Auto-posting', icon: Plug }),
      navItem('bio', { key: 'bio', label: 'Bio link page', icon: Link2 }),
      navItem('billing', { key: 'billing', label: 'Billing', icon: CreditCard }),
      navItem('api', { key: 'api', label: 'API keys', icon: KeyRound }),
      navItem('settings', { key: 'settings', label: 'Settings', icon: Settings }),
    ],
  },
];

const allNavItems: SocialNavItem[] = socialNavGroups.flatMap((group) => group.items);

/** One entry per page, for code that only knows the path. */
export const socialAppNav: SocialAppNavItem[] = allNavItems
  .filter((item) => !item.match || item.match.default)
  .map(({ sectionKey, label, path, icon, showChannelsPanel }) => ({
    key: sectionKey,
    label,
    href: path,
    icon,
    ...(showChannelsPanel ? { showChannelsPanel } : {}),
  }));

export const socialAppHome = `${SOCIAL_BASE_PATH}/overview`;

function isOnPath(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function getSocialAppNavItem(pathname: string): SocialAppNavItem | undefined {
  return socialAppNav.find((item) => isOnPath(pathname, item.href));
}

/**
 * Menu groups for a workspace role. Empty groups are left out. A MEMBER sees the ads pages only
 * with the "View ads" right on the client on screen.
 */
export function visibleNavGroups(
  role: 'OWNER' | 'ADMIN' | 'MEMBER',
  canViewAds = false
): SocialNavGroup[] {
  if (role !== 'MEMBER') return socialNavGroups;
  return socialNavGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.adminOnly && (!item.needsAdsView || canViewAds)),
    }))
    .filter((group) => group.items.length > 0);
}

/** The one menu item for an address. Items that share a page are told apart by their parameter. */
export function findActiveNavItem(
  pathname: string,
  params: { get(name: string): string | null }
): SocialNavItem | undefined {
  const onPage = allNavItems.filter((item) => isOnPath(pathname, item.path));
  return (
    onPage.find((item) => item.match && params.get(item.match.param) === item.match.value) ??
    onPage.find((item) => !item.match || item.match.default)
  );
}
