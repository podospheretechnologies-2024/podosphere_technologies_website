/** AI voice and AI clips: what a team member can pick, what it costs and the limits. Client-safe. */

export const AI_MEDIA_PAGE = '/dashboard/social/ai/video';
export const AI_MEDIA_API_ROUTE = '/api/social/ai/media';

export interface AiVoice {
  id: string;
  label: string;
}

/** Google's ready-made voices (docs: Gemini speech generation). They read Hindi, Hinglish and English. */
export const AI_VOICES = [
  { id: 'Sulafat', label: 'Sulafat, warm' },
  { id: 'Kore', label: 'Kore, firm' },
  { id: 'Leda', label: 'Leda, youthful' },
  { id: 'Aoede', label: 'Aoede, breezy' },
  { id: 'Achird', label: 'Achird, friendly' },
  { id: 'Puck', label: 'Puck, upbeat' },
  { id: 'Charon', label: 'Charon, informative' },
  { id: 'Gacrux', label: 'Gacrux, mature' },
] as const satisfies readonly AiVoice[];
export const AI_VOICE_IDS = AI_VOICES.map((voice) => voice.id) as [string, ...string[]];

export const AI_VOICE_STYLES = [
  { id: 'friendly', label: 'Friendly', hint: 'warm and friendly, natural Indian accent' },
  { id: 'confident', label: 'Confident', hint: 'clear and confident, natural Indian accent' },
  { id: 'excited', label: 'Excited', hint: 'energetic and excited, natural Indian accent' },
  { id: 'calm', label: 'Calm', hint: 'calm and reassuring, natural Indian accent' },
] as const;
export const AI_VOICE_STYLE_IDS = AI_VOICE_STYLES.map((style) => style.id) as [string, ...string[]];

/** About 75 seconds of speech, longer than a reel should be. */
export const AI_SCRIPT_MAX_LENGTH = 900;
export const AI_CLIP_PROMPT_MAX_LENGTH = 1500;
export const AI_DIALOGUE_MAX_LENGTH = 200;

export const AI_CLIP_SECONDS = [4, 6, 8, 10, 15] as const;
export type AiClipSeconds = (typeof AI_CLIP_SECONDS)[number];

export const AI_SPOKEN_LANGUAGES = ['Hinglish', 'Hindi', 'English'] as const;
export type AiSpokenLanguage = (typeof AI_SPOKEN_LANGUAGES)[number];

/**
 * Google's list prices, read on 27 Dec 2026 at aistudio.google.com/docs/pricing. The voice price is
 * the one that starts on 1 January 2027. A client on Google's free voice tier pays less than shown.
 */
const VOICE_USD_PER_TOKEN = 18 / 1_000_000;
const VOICE_TEXT_USD_PER_TOKEN = 1 / 1_000_000;
const VOICE_TOKENS_PER_SECOND = 25;
const CLIP_USD_PER_TOKEN = 12 / 1_000_000;
const CLIP_TOKENS_PER_SECOND = 5_792; // 720p

/** Only for "about ₹…" next to the dollar price. */
export const USD_TO_INR = 93;

/** Slow speech plus some spare, so the price on the button is the most it can cost. */
const SLOW_LETTERS_PER_SECOND = 8;
const SPARE_SECONDS = 3;
const USUAL_LETTERS_PER_SECOND = 13;

function roundUp(usd: number): number {
  return Math.ceil(usd * 10_000) / 10_000;
}

/** Longest voice a script may become; the service is told to stop there. */
export function maxVoiceSeconds(script: string): number {
  return Math.ceil(SPARE_SECONDS + script.trim().length / SLOW_LETTERS_PER_SECOND);
}

export function maxVoiceTokens(script: string): number {
  return maxVoiceSeconds(script) * VOICE_TOKENS_PER_SECOND;
}

/** For "about 20 seconds" under the text. */
export function usualVoiceSeconds(script: string): number {
  return Math.max(1, Math.round(script.trim().length / USUAL_LETTERS_PER_SECOND));
}

export function voiceCostUsd(script: string, seconds = maxVoiceSeconds(script)): number {
  return roundUp(
    seconds * VOICE_TOKENS_PER_SECOND * VOICE_USD_PER_TOKEN +
      script.length * VOICE_TEXT_USD_PER_TOKEN
  );
}

export function clipCostUsd(seconds: number): number {
  return roundUp(seconds * CLIP_TOKENS_PER_SECOND * CLIP_USD_PER_TOKEN);
}

export function formatAiCost(usd: number): string {
  const rupees = usd * USD_TO_INR;
  return `$${usd.toFixed(usd < 0.1 ? 3 : 2)} (about ₹${rupees < 10 ? rupees.toFixed(1) : Math.round(rupees)})`;
}

export const AI_MEDIA_MAX_LIMIT_USD = 500;

export const AI_CONSENT_NAME_MAX_LENGTH = 120;
export const AI_CONSENT_PURPOSE_MAX_LENGTH = 300;
export const AI_CONSENT_MAX_BYTES = 40 * 1024 * 1024;

/** A copied voice needs 10 to 20 seconds of clear speech; the consent below is at least that. */
export const AI_VOICE_SAMPLE_MIN_SECONDS = 8;
export const AI_VOICE_SAMPLE_MAX_SECONDS = 90;
/** The recording has to follow soon after the code was shown. */
export const AI_VOICE_RECORD_WITHIN_MS = 30 * 60 * 1000;
/** Almost 3 minutes of WAV. */
export const AI_SPEECH_MAX_BYTES = 8 * 1024 * 1024;
export const COPIED_VOICE_MODEL = 'pocket-tts-hindi';

/** What the owner of a voice reads out, with a code that is new every time. */
export function voiceConsentSentence(input: {
  personName: string;
  clientName: string;
  purpose: string;
  code: string;
  date: string;
}): string {
  return `Mera naam ${input.personName} hai aur main 18 saal se bada ya badi hoon. Main ${input.clientName} ko meri awaaz ki AI copy banane ki anumati deta ya deti hoon, sirf is kaam ke liye: ${input.purpose}. Aaj ki tareekh hai ${input.date}. Mera code hai ${[...input.code].join(' ')}. Main yeh anumati kabhi bhi wapas le sakta ya sakti hoon, aur tab meri recording aur awaaz delete ho jayegi.`;
}

/** What the person says in their recording. */
export function consentSentence(clientName: string): string {
  return `Mera naam ___ hai, main 18 saal se bada/badi hoon. Main ${clientName || 'is brand'} ko meri photo se AI video banane aur social media par daalne ki anumati deta/deti hoon. Main yeh anumati kabhi bhi wapas le sakta/sakti hoon.`;
}
