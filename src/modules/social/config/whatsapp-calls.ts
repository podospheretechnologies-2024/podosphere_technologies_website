/** How often a page asks for ringing calls. A person hangs up after 30 to 60 seconds. */
export const CALL_POLL_MS = 3_000;
export const CALL_POLL_HIDDEN_MS = 5_000;
/** Admins hear it too when the person of the chat does not take it in this time. */
export const CALL_ADMINS_AFTER_MS = 15_000;
/** No call rings longer. A start that reaches us later than this is over already. */
export const CALL_RINGS_MAX_MS = 90_000;
/** From pressing Answer to having a microphone; after that others may take the call. */
export const CALL_CONNECT_MAX_MS = 15_000;
/** The same once Meta was asked to connect it, which can take two tries. */
export const CALL_ACCEPT_MAX_MS = 30_000;
/** The browser in a call says this often that it is still there. */
export const CALL_BEAT_MS = 5_000;
/** Without a word from the browser for this long, the call is ended. */
export const CALL_SILENT_MAX_MS = 45_000;

/** People a day that a number must be allowed to start chats with, before Meta lets it take calls. */
export const CALL_DAILY_LIMIT = 2_000;

/** Meta's limit names, such as TIER_250, TIER_2K and TIER_UNLIMITED. Null when it is not one. */
export function dailyLimitOf(tier: string | null | undefined): number | null {
  if (tier === 'TIER_UNLIMITED') return Infinity;
  const match = /^TIER_(\d+)(K?)$/.exec(tier ?? '');
  return match ? Number(match[1]) * (match[2] ? 1000 : 1) : null;
}

/** The browser in a call that still rings at the other side asks this often. */
export const CALL_RINGING_BEAT_MS = 1_000;

/** Languages of Meta's announcement that a call is recorded. */
export const CALL_LANGUAGES = { hi: 'Hindi', en: 'English' } as const;
export type CallLanguage = keyof typeof CALL_LANGUAGES;

/** What a person reads when they are asked whether the number may call them. */
export const CALL_QUESTION: Record<CallLanguage, string> = {
  hi: 'हम आपको यहीं WhatsApp पर कॉल करना चाहते हैं। क्या हम कॉल कर सकते हैं?',
  en: 'We would like to call you here on WhatsApp. May we?',
};

/** Why calls are kept, until an admin writes it in their own words. Meta wants the language to fit. */
export const CALL_PURPOSE: Record<CallLanguage, string> = {
  hi: 'सेवा की गुणवत्ता और आगे की बातचीत',
  en: 'quality and follow-up',
};
export const callPurpose = (own: string, language: string): string =>
  own || CALL_PURPOSE[language as CallLanguage] || CALL_PURPOSE.en;

/** What a chat shows as its last line after a call. */
export const CALL_PREVIEW = {
  incoming: 'Incoming call',
  outgoing: 'Outgoing call',
  missed: 'Missed call',
} as const;
export const isCallPreview = (preview: string | null): boolean =>
  (Object.values(CALL_PREVIEW) as (string | null)[]).includes(preview);

export const CALL_PURPOSE_MAX = 250;
export const CALL_KEEP_DAYS = { min: 7, max: 365, default: 90 } as const;

/** Meta deletes a recording and a transcript after this time. */
export const CALL_FILES_AT_META_MS = 7 * 24 * 60 * 60 * 1000;
export const CALL_RECORDING_MAX_BYTES = 100 * 1024 * 1024;
