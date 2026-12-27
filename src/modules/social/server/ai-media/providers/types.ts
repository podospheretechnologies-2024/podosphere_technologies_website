import 'server-only';
import type { VideoShape } from '../../../lib/ai-video/draw-frame';

/**
 * A run that failed. `charged: false` only when the service clearly refused before making anything;
 * otherwise the expected cost keeps counting against the client's limit.
 */
export class AiMediaError extends Error {
  constructor(
    message: string,
    public readonly charged: boolean
  ) {
    super(message);
    this.name = 'AiMediaError';
  }
}

export interface VoiceRequest {
  script: string;
  voiceId: string;
  /** How it should sound, in plain English. */
  style: string;
  /** The service must stop there, so a run cannot cost more than was booked. */
  maxTokens: number;
}

export interface ClipRequest {
  prompt: string;
  seconds: number;
  shape: VideoShape;
  reference: { base64: string; mimeType: string } | null;
}

/** Another service is added by writing one of these and naming it in `index.ts`. */
export interface AiMediaProvider {
  id: string;
  voiceModel(): string;
  clipModel(): string;
  /** WAV file. */
  makeVoice(apiKey: string, model: string, request: VoiceRequest): Promise<Buffer>;
  /** MP4 file. */
  makeClip(
    apiKey: string,
    model: string,
    request: ClipRequest
  ): Promise<ReadableStream<Uint8Array>>;
}
