import 'server-only';
import type { SocialWhatsAppConnection } from '@/generated/prisma/client';
import { callPurpose } from '../../config/whatsapp-calls';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import type { CallCapture } from './whatsapp-call.graph';

export type CaptureSettings = Pick<
  SocialWhatsAppConnection,
  'callsRecord' | 'callsTranscribe' | 'callsRecordPurpose' | 'callsLanguage'
>;

/** What the settings of a number ask Meta to keep of a call; `{}` when nothing. */
export function captureFor(number: CaptureSettings): CallCapture {
  const wanted = {
    status: 'ENABLED' as const,
    purpose: callPurpose(number.callsRecordPurpose, number.callsLanguage),
    announcement_language: number.callsLanguage,
  };
  return {
    ...(number.callsRecord ? { recording: wanted } : {}),
    ...(number.callsTranscribe ? { transcription: wanted } : {}),
  };
}

/** What a call row says of it. */
export const askedOf = (capture: CallCapture) => ({
  recordingAsked: Boolean(capture.recording),
  transcriptAsked: Boolean(capture.transcription),
});

/** 100 is any wrong parameter. The others are about the call, the right or the token. */
const NOT_THE_CAPTURE = new Set([10, 190, 200, 138006, 138007, 138021, 138038]);

function mayBeTheCapture(error: unknown): boolean {
  return (
    error instanceof GraphApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    !NOT_THE_CAPTURE.has(error.code ?? 0)
  );
}

/**
 * Talking matters more than the recording: when Meta refuses the request with it, it is asked once
 * more without. Says what was really asked.
 */
export async function withCapture<T>(
  capture: CallCapture,
  ask: (capture: CallCapture) => Promise<T>
): Promise<{ result: T; asked: ReturnType<typeof askedOf>; note: string | null }> {
  try {
    return { result: await ask(capture), asked: askedOf(capture), note: null };
  } catch (error) {
    if (Object.keys(capture).length === 0 || !mayBeTheCapture(error)) throw error;
    const result = await ask({});
    return { result, asked: askedOf({}), note: 'Meta refused to record this call' };
  }
}
