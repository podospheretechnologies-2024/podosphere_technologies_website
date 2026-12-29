import { apiFetch } from '@/shared/lib/fetcher';
import { AI_MEDIA_API_ROUTE, type AiSpokenLanguage } from '../config/ai-media';
import type { AiMediaJobItem, VoiceToRecord } from '../types/ai-media';
import type { MediaItem } from '../types/media';
import type { VideoShape } from './ai-video/draw-frame';

/** Every call names its client, so a switch in another tab cannot move a run to someone else. */
export function aiMediaUrl(clientId: string, path = ''): string {
  return `${AI_MEDIA_API_ROUTE}${path}?client=${encodeURIComponent(clientId)}`;
}

function sendJson<T>(url: string, method: string, body: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function makeVoice(
  clientId: string,
  input: { script: string; voiceId: string; style: string; shownCostUsd: number }
): Promise<AiMediaJobItem> {
  return sendJson(aiMediaUrl(clientId, '/voice'), 'POST', input);
}

export function makeClip(
  clientId: string,
  input: {
    prompt: string;
    seconds: number;
    shape: VideoShape;
    dialogue?: string;
    dialogueLanguage?: AiSpokenLanguage;
    referenceMediaId?: string;
    realPerson?: boolean;
    consentId?: string;
    shownCostUsd: number;
  }
): Promise<AiMediaJobItem> {
  return sendJson(aiMediaUrl(clientId, '/clip'), 'POST', input);
}

export function deleteAiMedia(clientId: string, id: string): Promise<void> {
  return apiFetch<void>(aiMediaUrl(clientId, `/${id}`), { method: 'DELETE' });
}

export function setAiMediaLimit(clientId: string, limitUsd: number): Promise<unknown> {
  return sendJson(aiMediaUrl(clientId, '/limit'), 'PUT', { limitUsd });
}

export function addConsent(
  clientId: string,
  input: { personName: string; purpose: string; recording: File }
): Promise<unknown> {
  return apiFetch(aiMediaUrl(clientId, '/consents'), {
    method: 'POST',
    headers: {
      'Content-Type': input.recording.type || 'application/octet-stream',
      'X-Person-Name': encodeURIComponent(input.personName),
      'X-Purpose': encodeURIComponent(input.purpose),
      'X-Adult': 'true',
    },
    body: input.recording,
  });
}

export function startVoice(
  clientId: string,
  input: { personName: string; purpose: string }
): Promise<VoiceToRecord> {
  return sendJson(aiMediaUrl(clientId, '/voices'), 'POST', { ...input, adult: true });
}

export function sendVoiceRecording(
  clientId: string,
  id: string,
  recording: Blob
): Promise<unknown> {
  return apiFetch(aiMediaUrl(clientId, `/voices/${id}/recording`), {
    method: 'PUT',
    headers: { 'Content-Type': recording.type || 'application/octet-stream' },
    body: recording,
  });
}

export function saveCopiedSpeech(
  clientId: string,
  voiceId: string,
  input: { script: string; speech: Blob }
): Promise<AiMediaJobItem> {
  const body = new FormData();
  body.set('script', input.script);
  body.set('speech', input.speech, 'voice.wav');
  return apiFetch(aiMediaUrl(clientId, `/voices/${voiceId}/speech`), { method: 'POST', body });
}

export function changeConsent(
  clientId: string,
  id: string,
  action: 'approve' | 'withdraw'
): Promise<unknown> {
  return sendJson(aiMediaUrl(clientId, `/consents/${id}`), 'PATCH', { action });
}

export function saveAiVideo(
  clientId: string,
  input: { video: Blob; fileName: string; jobIds: string[] }
): Promise<MediaItem> {
  return apiFetch<MediaItem>(aiMediaUrl(clientId, '/save'), {
    method: 'POST',
    headers: {
      'Content-Type': 'video/mp4',
      'X-File-Name': encodeURIComponent(input.fileName),
      'X-Ai-Jobs': input.jobIds.join(','),
    },
    body: input.video,
  });
}
