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
  createdAt: string;
}

export interface AiConsentItem {
  id: string;
  personName: string;
  purpose: string;
  status: 'waiting' | 'approved' | 'withdrawn';
  createdAt: string;
}

export interface AiMediaOverview {
  clientName: string;
  /** False when this client has no Gemini key. */
  keyReady: boolean;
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
