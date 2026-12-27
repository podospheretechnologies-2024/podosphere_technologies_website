import { TAG_NAME_MAX_LENGTH } from './settings';

/** One goal and theme for a client's month; see server/ai/campaign-theme.service.ts. */
export const CAMPAIGN_THEMES_API_ROUTE = '/api/social/ai/campaign-themes';

/** Goals adapted from Open Pomelli (MIT License), see THIRD_PARTY_NOTICES.md. */
export const CAMPAIGN_GOALS = [
  { value: 'LEADS', label: 'Leads', description: 'Get enquiries from people who may buy' },
  { value: 'LAUNCH', label: 'Launch', description: 'Announce a new product or service' },
  { value: 'SALES', label: 'Sales', description: 'Drive purchases or sign-ups' },
  { value: 'AWARENESS', label: 'Awareness', description: 'Reach people who do not know the brand' },
  { value: 'ENGAGEMENT', label: 'Engagement', description: 'Get comments, shares and saves' },
  { value: 'AUTHORITY', label: 'Authority', description: 'Show know-how and a point of view' },
] as const;
export type CampaignGoal = (typeof CAMPAIGN_GOALS)[number]['value'];

/** This month and the next two. */
export const CAMPAIGN_MONTHS = 3;
export const CAMPAIGN_OPTIONS = 3;
export const CAMPAIGN_FOCUS_MAX_LENGTH = 300;
/** The title is also the tag on the drafts. */
export const CAMPAIGN_TITLE_MAX_LENGTH = TAG_NAME_MAX_LENGTH;
export const CAMPAIGN_MESSAGE_MAX_LENGTH = 200;
export const CAMPAIGN_HOOK_MAX_LENGTH = 160;
export const CAMPAIGN_CTA_MAX_LENGTH = 80;
export const CAMPAIGN_ANGLE_MAX_LENGTH = 160;
