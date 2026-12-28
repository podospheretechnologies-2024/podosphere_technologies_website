/*
 * Read by the background worker too, so nothing here may import React or the icon library. The
 * icons are in portal-tab-icons.ts.
 */

/**
 * Stable ids for portal routes under `/portal/[id]`. The ids never change (they are stored per
 * client and used in URLs); only the labels follow the admin app's names.
 * The order here is the default left-menu order and mirrors the admin rail.
 */
export const PORTAL_TAB_IDS = [
  'overview',
  'content',
  'agent',
  'analytics',
  'brand',
  'plugs',
  'channels',
  'whatsapp',
  'sales',
  'requests',
  'chat',
  'ads',
  'inbox',
  'leads',
  'reports',
] as const;

export type PortalTabId = (typeof PORTAL_TAB_IDS)[number];

/** What the client may do on a tab. `act` includes everything `view` allows. */
export const PORTAL_ACCESS_LEVELS = ['off', 'view', 'act'] as const;
export type PortalAccessLevel = (typeof PORTAL_ACCESS_LEVELS)[number];

export type PortalTabsConfig = {
  /** Explicit overrides. Missing key = use connection-aware default. */
  tabs?: Partial<Record<PortalTabId, PortalAccessLevel>>;
  /** Left-menu order set by the agency. Tabs not listed keep the default order after these. */
  order?: PortalTabId[];
  /** Ads tab: show spend amounts. Default true. */
  adSpendVisible?: boolean;
  /**
   * The client may add new Facebook and Instagram accounts themselves. Default false; needs "Can act"
   * on Integrations. Reconnecting an own account only needs "Can act".
   */
  connectNewChannels?: boolean;
  /**
   * Portal WhatsApp "Can act": max outbound messages (replies + templates) per UTC day.
   * Default 50 when missing or invalid.
   */
  whatsappDailyCap?: number;
  /**
   * When true, client-prepared broadcasts need agency approval before send.
   * Default true. Unused until broadcast story A3.3.
   */
  whatsappBroadcastNeedsApproval?: boolean;
  /**
   * Send this client's new leads to the agency's Operations portal. Default false. Belongs to one
   * client: never copied to other clients or to the defaults for new ones.
   */
  shareLeadsWithOpsPortal?: boolean;
};

/** Default daily outbound cap for portal WhatsApp act sends. */
export const DEFAULT_WHATSAPP_DAILY_CAP = 50;

/** Connection flags used by `enabled()` — never trust URL/body for these. */
export type PortalClientFlags = {
  hasChannels: boolean;
  hasAds: boolean;
  hasShopify: boolean;
  hasLeadSources: boolean;
  hasWhatsApp: boolean;
  portalTabs: PortalTabsConfig | null;
};

export type PortalTabDefinition = {
  id: PortalTabId;
  label: string;
  /** Plainer name in the client's own menu; the agency's Portal control keeps `label`. */
  clientLabel?: string;
  href: string;
  /** Whether this tab shows for the client (override → connection default). */
  enabled: (client: PortalClientFlags) => boolean;
  /** What the client can do with "Can act". Missing = the tab is read-only, so only Hidden / View. */
  actions?: string;
  /** Agency UI hint when the default is connection-gated. */
  defaultHint?: string;
};

export const PORTAL_BASE_PATH = '/portal';

function defaultEnabled(id: PortalTabId, client: PortalClientFlags): boolean {
  switch (id) {
    case 'overview':
    case 'content':
    case 'analytics':
    case 'reports':
    case 'channels':
    case 'brand':
    case 'requests':
      return true;
    case 'ads':
      return client.hasAds;
    case 'sales':
      // Growth works with Shopify and/or ads (GA4 shows when assigned).
      return client.hasShopify || client.hasAds;
    case 'leads':
      return client.hasLeadSources;
    case 'whatsapp':
      return client.hasWhatsApp;
    case 'inbox':
      return client.hasChannels;
    // Optional / costly tabs — agency must switch on.
    // Chat too: a new tab must not appear in a client's portal by itself.
    case 'plugs':
    case 'agent':
    case 'chat':
      return false;
    default:
      return false;
  }
}

export const portalTabs: PortalTabDefinition[] = [
  {
    id: 'overview',
    label: 'Overview',
    href: `${PORTAL_BASE_PATH}/overview`,
    enabled: (client) => isPortalTabEnabled('overview', client),
  },
  {
    id: 'content',
    label: 'Calendar',
    href: `${PORTAL_BASE_PATH}/content`,
    enabled: (client) => isPortalTabEnabled('content', client),
    actions: 'Approve posts, ask for changes, leave notes, request a post',
  },
  {
    id: 'agent',
    label: 'Agent',
    clientLabel: 'Ask AI',
    href: `${PORTAL_BASE_PATH}/agent`,
    enabled: (client) => isPortalTabEnabled('agent', client),
    actions: 'Chat with AI about this client only',
    defaultHint: 'Off by default — each chat uses AI credits',
  },
  {
    id: 'analytics',
    label: 'Analytics',
    href: `${PORTAL_BASE_PATH}/analytics`,
    enabled: (client) => isPortalTabEnabled('analytics', client),
  },
  {
    id: 'brand',
    label: 'Media',
    href: `${PORTAL_BASE_PATH}/brand`,
    enabled: (client) => isPortalTabEnabled('brand', client),
    actions: 'Edit the brand kit, upload photos',
  },
  {
    id: 'plugs',
    label: 'Plugs',
    clientLabel: 'Auto replies',
    href: `${PORTAL_BASE_PATH}/plugs`,
    enabled: (client) => isPortalTabEnabled('plugs', client),
    defaultHint: 'Off by default — view auto-reply rules for own channels',
  },
  {
    id: 'channels',
    label: 'Integrations',
    clientLabel: 'Connected accounts',
    href: `${PORTAL_BASE_PATH}/channels`,
    enabled: (client) => isPortalTabEnabled('channels', client),
    actions: 'Reconnect their own accounts, and connect new ones when switched on below',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    href: `${PORTAL_BASE_PATH}/whatsapp`,
    enabled: (client) => isPortalTabEnabled('whatsapp', client),
    actions: 'Reply in chats and send approved templates',
    defaultHint: 'On when a WhatsApp number is linked to this client',
  },
  {
    id: 'sales',
    label: 'Growth',
    href: `${PORTAL_BASE_PATH}/sales`,
    enabled: (client) => isPortalTabEnabled('sales', client),
    actions: 'Approve campaign plans and blogs, send ideas',
    defaultHint: 'On when Shopify or ads are linked',
  },
  {
    id: 'requests',
    label: 'Requests',
    href: `${PORTAL_BASE_PATH}/requests`,
    enabled: (client) => isPortalTabEnabled('requests', client),
    actions: 'Send a new request to the agency',
  },
  {
    id: 'chat',
    label: 'Chat',
    href: `${PORTAL_BASE_PATH}/chat`,
    enabled: (client) => isPortalTabEnabled('chat', client),
    actions: 'Write to your team and send files',
    defaultHint: 'Off by default. Your side is in Chat',
  },
  {
    id: 'ads',
    label: 'Ads',
    href: `${PORTAL_BASE_PATH}/ads`,
    enabled: (client) => isPortalTabEnabled('ads', client),
    defaultHint: 'On when Meta or Google Ads is linked',
  },
  {
    id: 'inbox',
    label: 'Inbox',
    href: `${PORTAL_BASE_PATH}/inbox`,
    enabled: (client) => isPortalTabEnabled('inbox', client),
    actions: 'Reply to comments and DMs on own channels',
    defaultHint: 'On when a social channel is linked',
  },
  {
    id: 'leads',
    label: 'Leads',
    href: `${PORTAL_BASE_PATH}/leads`,
    enabled: (client) => isPortalTabEnabled('leads', client),
    actions: 'Change lead status',
    defaultHint: 'On when ads or WhatsApp is linked',
  },
  {
    id: 'reports',
    label: 'Reports',
    href: `${PORTAL_BASE_PATH}/reports`,
    enabled: (client) => isPortalTabEnabled('reports', client),
  },
];

export function getPortalTab(id: PortalTabId): PortalTabDefinition | undefined {
  return portalTabs.find((tab) => tab.id === id);
}

/** Highest level a tab supports: read-only tabs stop at `view`. */
function maxLevel(id: PortalTabId): PortalAccessLevel {
  return getPortalTab(id)?.actions ? 'act' : 'view';
}

/** The client's level on one tab: agency override first, then the connection-aware default. */
export function portalTabLevel(id: PortalTabId, client: PortalClientFlags): PortalAccessLevel {
  const top = maxLevel(id);
  const override = client.portalTabs?.tabs?.[id];
  if (override === 'off') return 'off';
  if (override === 'view') return 'view';
  if (override === 'act') return top;
  // Default keeps what clients could already do before access levels existed.
  return defaultEnabled(id, client) ? top : 'off';
}

export function isPortalTabEnabled(id: PortalTabId, client: PortalClientFlags): boolean {
  return portalTabLevel(id, client) !== 'off';
}

export function canPortalAct(id: PortalTabId, client: PortalClientFlags): boolean {
  return portalTabLevel(id, client) === 'act';
}

export function canPortalConnectNew(client: PortalClientFlags): boolean {
  return canPortalAct('channels', client) && client.portalTabs?.connectNewChannels === true;
}

export function isPortalAdSpendVisible(client: Pick<PortalClientFlags, 'portalTabs'>): boolean {
  const value = client.portalTabs?.adSpendVisible;
  return typeof value === 'boolean' ? value : true;
}

function tabsConfigOf(
  source: PortalClientFlags | PortalTabsConfig | null | undefined
): PortalTabsConfig | null {
  if (!source) return null;
  if ('portalTabs' in source) return source.portalTabs ?? null;
  return source;
}

/** Portal WhatsApp act: messages allowed per UTC day (default 50). */
export function portalWhatsAppDailyCap(
  source: PortalClientFlags | PortalTabsConfig | null | undefined
): number {
  const value = tabsConfigOf(source)?.whatsappDailyCap;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.min(Math.floor(value), 10_000);
  }
  return DEFAULT_WHATSAPP_DAILY_CAP;
}

/**
 * Whether portal-prepared broadcasts need agency approval (default true).
 */
export function portalWhatsAppBroadcastNeedsApproval(
  source: PortalClientFlags | PortalTabsConfig | null | undefined
): boolean {
  const value = tabsConfigOf(source)?.whatsappBroadcastNeedsApproval;
  return typeof value === 'boolean' ? value : true;
}

/** All tabs in the agency's order (listed ids first, the rest in default order). */
export function orderedPortalTabs(order?: PortalTabId[] | null): PortalTabDefinition[] {
  if (!order || order.length === 0) return portalTabs;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...portalTabs].sort((a, b) => {
    const left = rank.get(a.id) ?? order.length + portalTabs.indexOf(a);
    const right = rank.get(b.id) ?? order.length + portalTabs.indexOf(b);
    return left - right;
  });
}

export function enabledPortalTabs(client: PortalClientFlags): PortalTabDefinition[] {
  return orderedPortalTabs(client.portalTabs?.order).filter((tab) => tab.enabled(client));
}

/** What a client looks for most, for the bottom bar of a phone. */
const PHONE_BAR_FIRST: PortalTabId[] = [
  'overview',
  'content',
  'chat',
  'leads',
  'requests',
  'inbox',
];
/** "More" is the fifth button. */
const PHONE_BAR_TABS = 4;

/** The tabs of the phone's bottom bar, from the ones that are on. Gaps are filled in menu order. */
export function phoneBarTabs(enabled: PortalTabId[]): PortalTabId[] {
  const first = PHONE_BAR_FIRST.filter((id) => enabled.includes(id));
  return [...new Set([...first, ...enabled])].slice(0, PHONE_BAR_TABS);
}

function isTabId(value: unknown): value is PortalTabId {
  return typeof value === 'string' && (PORTAL_TAB_IDS as readonly string[]).includes(value);
}

/** Reads the stored Json. Old rows hold `true` / `false`; they mean "default level" / "off". */
export function parsePortalTabsConfig(value: unknown): PortalTabsConfig | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const tabs: Partial<Record<PortalTabId, PortalAccessLevel>> = {};
  if (raw.tabs && typeof raw.tabs === 'object' && !Array.isArray(raw.tabs)) {
    const map = raw.tabs as Record<string, unknown>;
    for (const id of PORTAL_TAB_IDS) {
      const entry = map[id];
      if (entry === true) tabs[id] = 'act';
      else if (entry === false) tabs[id] = 'off';
      else if (entry === 'off' || entry === 'view' || entry === 'act') tabs[id] = entry;
    }
  }
  const order = Array.isArray(raw.order) ? [...new Set(raw.order.filter(isTabId))] : [];
  const adSpendVisible = typeof raw.adSpendVisible === 'boolean' ? raw.adSpendVisible : undefined;
  const connectNewChannels = raw.connectNewChannels === true ? true : undefined;
  const whatsappDailyCap =
    typeof raw.whatsappDailyCap === 'number' &&
    Number.isFinite(raw.whatsappDailyCap) &&
    raw.whatsappDailyCap >= 1
      ? Math.min(Math.floor(raw.whatsappDailyCap), 10_000)
      : undefined;
  const whatsappBroadcastNeedsApproval =
    typeof raw.whatsappBroadcastNeedsApproval === 'boolean'
      ? raw.whatsappBroadcastNeedsApproval
      : undefined;
  const shareLeadsWithOpsPortal = raw.shareLeadsWithOpsPortal === true ? true : undefined;
  if (
    Object.keys(tabs).length === 0 &&
    order.length === 0 &&
    adSpendVisible === undefined &&
    connectNewChannels === undefined &&
    whatsappDailyCap === undefined &&
    whatsappBroadcastNeedsApproval === undefined &&
    shareLeadsWithOpsPortal === undefined
  ) {
    return null;
  }
  return {
    ...(Object.keys(tabs).length > 0 ? { tabs } : {}),
    ...(order.length > 0 ? { order } : {}),
    ...(adSpendVisible !== undefined ? { adSpendVisible } : {}),
    ...(connectNewChannels ? { connectNewChannels } : {}),
    ...(whatsappDailyCap !== undefined ? { whatsappDailyCap } : {}),
    ...(whatsappBroadcastNeedsApproval !== undefined ? { whatsappBroadcastNeedsApproval } : {}),
    ...(shareLeadsWithOpsPortal ? { shareLeadsWithOpsPortal } : {}),
  };
}
