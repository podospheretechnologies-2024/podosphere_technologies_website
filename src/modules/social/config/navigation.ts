import type { NavItem, NavSection } from '@/shared/types/navigation';

export const SOCIAL_BASE_PATH = '/dashboard/social';

export const socialSections = {
  overview: {
    label: 'Home',
    href: `${SOCIAL_BASE_PATH}/overview`,
    description: 'Agency snapshot across clients from stored data.',
  },
  calendar: {
    label: 'Calendar',
    href: `${SOCIAL_BASE_PATH}/calendar`,
    description: 'Plan, schedule and publish posts across all channels.',
  },
  channels: {
    label: 'Connect accounts',
    href: `${SOCIAL_BASE_PATH}/channels`,
    description: 'Connect and manage social media accounts.',
  },
  media: {
    label: 'Media',
    href: `${SOCIAL_BASE_PATH}/media`,
    description: 'Upload and organise images and videos for your posts.',
  },
  ai: {
    label: 'AI assistant',
    href: `${SOCIAL_BASE_PATH}/ai`,
    description: 'Generate post ideas, threads and images with AI.',
  },
  automation: {
    label: 'Auto-posting',
    href: `${SOCIAL_BASE_PATH}/automation`,
    description: 'Auto-post from RSS feeds and send webhooks after publishing.',
  },
  bio: {
    label: 'Bio link page',
    href: `${SOCIAL_BASE_PATH}/bio`,
    description: 'Build a public link-in-bio page with click tracking.',
  },
  analytics: {
    label: 'Instagram & Facebook',
    href: `${SOCIAL_BASE_PATH}/analytics`,
    description: 'Track channel and post performance.',
  },
  ops: {
    label: 'Client desk',
    href: `${SOCIAL_BASE_PATH}/ops`,
    description: 'Track retainers, collections, renewals and service delivery (admins only).',
  },
  ads: {
    label: 'Ads',
    href: `${SOCIAL_BASE_PATH}/ads`,
    description: 'Live ads, spend and campaigns from your Meta ad accounts (read-only).',
  },
  whatsapp: {
    label: 'WhatsApp',
    href: `${SOCIAL_BASE_PATH}/whatsapp`,
    description: 'Chats, replies and templates from your WhatsApp business number.',
  },
  inbox: {
    label: 'Inbox',
    href: `${SOCIAL_BASE_PATH}/inbox`,
    description: 'Facebook Page and Instagram messages and comments.',
  },
  leads: {
    label: 'Leads',
    href: `${SOCIAL_BASE_PATH}/leads`,
    description: 'People who filled in a lead form or wrote from an ad.',
  },
  reports: {
    label: 'Client reports',
    href: `${SOCIAL_BASE_PATH}/reports`,
    description: 'Automated monthly client reports.',
  },
  billing: {
    label: 'Billing',
    href: `${SOCIAL_BASE_PATH}/billing`,
    description: 'Plans, Razorpay checkout and limits.',
  },
  api: {
    label: 'API keys',
    href: `${SOCIAL_BASE_PATH}/api`,
    description: 'Public API keys for /api/v1.',
  },
  settings: {
    label: 'Settings',
    href: `${SOCIAL_BASE_PATH}/settings`,
    description: 'Signatures, post templates and tags.',
  },
} satisfies Record<string, NavItem>;

export type SocialSectionKey = keyof typeof socialSections;

export const socialNavigation: NavSection = {
  title: 'Social Media',
  items: Object.values(socialSections),
};
