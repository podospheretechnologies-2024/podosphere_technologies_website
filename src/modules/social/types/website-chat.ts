/** A website channel as the admin screen shows it. Dates are ISO strings. */
export interface WebsiteChannelItem {
  id: string;
  clientId: string;
  name: string;
  siteUrl: string;
  keyPrefix: string;
  active: boolean;
  createdAt: string;
  /** Conversations started in the last 30 days. */
  recentChats: number;
}

/** Only in the answer to "create" and "new key". Never readable again. */
export interface WebsiteChannelWithKey extends WebsiteChannelItem {
  key: string;
}

export interface SaveWebsiteChannelInput {
  name: string;
  siteUrl: string;
}

export interface WebsiteChannelList {
  canEdit: boolean;
  channels: WebsiteChannelItem[];
}

/** On a chat's detail when its platform is 'website'. */
export interface WebsiteVisitorInfo {
  name: string | null;
  phone: string | null;
  pagePath: string | null;
  siteUrl: string;
  lastSeenAt: string;
  endedAt: string | null;
}
