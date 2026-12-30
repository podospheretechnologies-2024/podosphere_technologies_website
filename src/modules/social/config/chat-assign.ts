/** Where a new chat or lead comes from. One from a WhatsApp ad is also a WhatsApp chat. */
export const ASSIGN_CHANNELS = [
  'whatsapp',
  'whatsapp_ad',
  'instagram',
  'facebook',
  'website',
  'lead_form',
] as const;
export type AssignChannel = (typeof ASSIGN_CHANNELS)[number];

export const ASSIGN_CHANNEL_LABELS: Record<AssignChannel, string> = {
  whatsapp: 'WhatsApp',
  whatsapp_ad: 'WhatsApp ad',
  instagram: 'Instagram',
  facebook: 'Facebook',
  website: 'Website chat',
  lead_form: 'Lead form',
};

export const ASSIGN_RULES_MAX = 50;
export const ASSIGN_RULE_NAME_MAX = 80;
export const ASSIGN_WORDS_MAX = 30;
export const ASSIGN_WORD_LENGTH_MAX = 60;
export const ASSIGN_COUNTRIES_MAX = 60;
export const ASSIGN_TEAM_MAX = 50;

/** "Share out" takes chats and leads that are not older than this, at most so many at once. */
export const SHARE_OUT_DAYS = 30;
export const SHARE_OUT_MAX = 200;
