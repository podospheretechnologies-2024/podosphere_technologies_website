/**
 * The AI team of one client: five roles that do a social media manager's work together. A person
 * decides at every hand-over, and nothing here publishes or sends by itself.
 */
export const AI_TEAM_API_ROUTE = '/api/social/ai-team';

export const AI_TEAM_ROLES = ['RESEARCHER', 'PLANNER', 'MAKER', 'REVIEWER', 'CLIENT_HELPER'] as const;
export type AiTeamRole = (typeof AI_TEAM_ROLES)[number];

export const AI_TEAM_ROLE_INFO: Record<AiTeamRole, { name: string; does: string }> = {
  RESEARCHER: {
    name: 'Researcher',
    does: 'Reads the client’s website and the competitors’ websites, and suggests our own version.',
  },
  PLANNER: { name: 'Planner', does: 'Plans the month around one goal and fills it with drafts.' },
  MAKER: { name: 'Maker', does: 'Makes carousels, pictures, reel scripts and captions.' },
  REVIEWER: {
    name: 'Reviewer',
    does: 'Looks for mistakes, wrong facts and off-brand words. Changes nothing itself.',
  },
  CLIENT_HELPER: {
    name: 'Client helper',
    does: 'Writes the approval message and replies to the client. You press Send.',
  },
};

/** What the maker can make for a post. A reel is a script: a person films it. */
export const MADE_FORMATS = ['carousel', 'picture', 'reel'] as const;
export type MadeFormat = (typeof MADE_FORMATS)[number];
export const MADE_FORMAT_LABELS: Record<MadeFormat, string> = {
  carousel: 'Carousel',
  picture: 'Picture',
  reel: 'Reel script',
};

export const SLIDE_LAYOUTS = [
  'cover',
  'point',
  'list',
  'steps',
  'compare',
  'quote',
  'closing',
] as const;
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];
export const SLIDE_LAYOUT_LABELS: Record<SlideLayout, string> = {
  cover: 'Cover',
  point: 'One point',
  list: 'Checklist',
  steps: 'Steps',
  compare: 'Two sides',
  quote: 'Big line',
  closing: 'Last slide',
};

/** Background of all slides of a post. */
export const SLIDE_LOOKS = ['brand', 'light', 'dark'] as const;
export type SlideLook = (typeof SLIDE_LOOKS)[number];
export const SLIDE_LOOK_LABELS: Record<SlideLook, string> = {
  brand: 'Brand colour',
  light: 'Light',
  dark: 'Dark',
};

/** 4:5, the tallest picture an Instagram feed post can have. */
export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1350;

export const SLIDE_LIMITS = {
  /** Instagram and Facebook take ten. */
  slides: 10,
  label: 28,
  title: 90,
  text: 170,
  items: 6,
  item: 60,
  sideLabel: 24,
  sideText: 110,
} as const;

export const MADE_LIMITS = { caption: 2200, hashtags: 5, altText: 300, wish: 500 } as const;

export const CLIENT_MESSAGE_LANGUAGES = ['english', 'hinglish', 'hindi'] as const;
export type ClientMessageLanguage = (typeof CLIENT_MESSAGE_LANGUAGES)[number];
export const CLIENT_MESSAGE_LANGUAGE_LABELS: Record<ClientMessageLanguage, string> = {
  english: 'English',
  hinglish: 'Hinglish',
  hindi: 'हिन्दी',
};
export const CLIENT_MESSAGE_MAX_LENGTH = 1500;

export const COMPETITOR_SITES_MAX = 5;
/** Ideas of one research round. */
export const RESEARCH_MAX_IDEAS = 8;

/** Posts one press can give to the maker or the reviewer. */
export const AI_TEAM_MAX_POSTS = 31;
export const AI_TEAM_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const AI_TEAM_MONTHS = 3;
