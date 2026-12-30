import type { VideoShape } from '../lib/ai-video/draw-frame';
import type { AiSpokenLanguage } from '../config/ai-media';

export type AiMediaKind = 'voice' | 'clip';
export type AiMediaStatus = 'queued' | 'running' | 'ready' | 'failed';

export interface AiMediaJobItem {
  id: string;
  kind: AiMediaKind;
  status: AiMediaStatus;
  prompt: string;
  shape: VideoShape | null;
  costUsd: number;
  seconds: number | null;
  error: string | null;
  /** The real person in this clip took their consent back, so it cannot be used any more. */
  consentWithdrawn: boolean;
  createdAt: string;
}

export interface AiConsentItem {
  id: string;
  kind: 'photo' | 'voice';
  personName: string;
  purpose: string;
  status: 'waiting' | 'approved' | 'withdrawn';
  hasRecording: boolean;
  /** Voice: what the person has to say in the recording. */
  spokenCode: string | null;
  createdAt: string;
}

/** A voice whose owner still has to read out `sentence`. */
export interface VoiceToRecord {
  id: string;
  sentence: string;
}

export interface AiMediaOverview {
  clientName: string;
  /** Whose Gemini key is charged: the client's own or the agency's. Null = there is none. */
  payer: 'client' | 'agency' | null;
  limitUsd: number;
  spentUsd: number;
  /** OWNER / ADMIN: sets the limit and approves consents. */
  canManage: boolean;
  brand: { name: string; primary: string; onPrimary: string };
  jobs: AiMediaJobItem[];
  consents: AiConsentItem[];
}

export interface VoiceOptions {
  voiceId: string;
  style: string;
}

export interface ClipOptions {
  seconds: number;
  shape: VideoShape;
  dialogue: string | null;
  dialogueLanguage: AiSpokenLanguage | null;
  referenceMediaId: string | null;
}
