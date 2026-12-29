import 'server-only';
import { costFromTokenSums } from '../ai/claude.client';
import { resolveGeminiModel } from '../ai/providers/gemini.adapter';
import { reelFps } from './reels/reel.prompt';

/** What a press costs about, in US dollars by list prices, said before the press. */
function usdOf(model: string, inputTokens: number, outputTokens: number): number {
  return costFromTokenSums(model, {
    inputTokens,
    outputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
}

/** One picture at high resolution, and one second of sound. */
const PICTURE_TOKENS = 280;
const SOUND_TOKENS = 32;
/** Instructions and caption. */
const REEL_TEXT_TOKENS = 1_500;
const REEL_OUTPUT_TOKENS = 6_000;

/** Taking one reel apart. */
export function reelUsd(model: string, seconds: number): number {
  const perSecond = PICTURE_TOKENS * reelFps(seconds) + SOUND_TOKENS;
  return usdOf(
    resolveGeminiModel(model),
    Math.round(seconds * perSecond) + REEL_TEXT_TOKENS,
    REEL_OUTPUT_TOKENS
  );
}

/** Our own version of a reel; text only, on the client's text model. */
export function versionUsd(model: string): number {
  return usdOf(model, 5_000, 4_000);
}

/** The report: everything that was collected goes in once. */
export function reportUsd(model: string): number {
  return usdOf(model, 26_000, 7_000);
}

export function calendarUsd(model: string): number {
  return usdOf(model, 14_000, 9_000);
}
