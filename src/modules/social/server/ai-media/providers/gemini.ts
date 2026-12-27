import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { fetchWithTimeout } from '../../ai/providers/shared';
import { AiMediaError, type AiMediaProvider } from './types';
import { pcmToWav } from './wav';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const VOICE_TIMEOUT_MS = 2 * 60 * 1000;
// Node's fetch gives up on an answer that has not started after 5 minutes.
const CLIP_TIMEOUT_MS = 4.5 * 60 * 1000;
const FILE_TIMEOUT_MS = 60 * 1000;
const FILE_POLL_MS = 3_000;
const FILE_POLLS = 40;

type Json = Record<string, unknown>;

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null;
}

async function toError(response: Response, what: string): Promise<AiMediaError> {
  const text = await response.text().catch(() => '');
  console.error(`[ai-media] gemini ${what} ${response.status}`, text.slice(0, 500));
  let reason = '';
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
    if (typeof message === 'string') reason = message.slice(0, 200);
  } catch {
    // not JSON
  }
  switch (response.status) {
    case 400:
      if (/api key/i.test(reason)) return new AiMediaError('The Gemini API key is not valid.', false);
      return new AiMediaError(`Google did not accept this request. ${reason}`.trim(), false);
    case 401:
    case 403:
      return new AiMediaError('The Gemini API key is not valid or may not use this model.', false);
    case 404:
      return new AiMediaError('This Gemini key has no access to the model.', false);
    case 429:
      return new AiMediaError(
        'Google has no quota left on this key. AI video needs billing switched on in Google AI Studio.',
        false
      );
    default:
      return new AiMediaError('Google could not finish this. Try again later.', response.status !== 503);
  }
}

async function call(
  apiKey: string,
  path: string,
  body: Json | null,
  timeoutMs: number,
  what: string
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchWithTimeout(
      `${BASE_URL}/${path}`,
      {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      timeoutMs
    );
  } catch (error) {
    console.error(`[ai-media] gemini ${what} failed`, error instanceof Error ? error.message : error);
    // The service may have done the work, so the cost stays.
    throw new AiMediaError('Google did not answer in time. Check your Google usage first.', true);
  }
  if (!response.ok) throw await toError(response, what);
  return response;
}

interface InlineAudio {
  data: string;
  mimeType: string;
}

function finishReason(answer: unknown): string | undefined {
  return (answer as { candidates?: { finishReason?: string }[] } | null)?.candidates?.[0]
    ?.finishReason;
}

function findAudio(answer: unknown): InlineAudio | null {
  const parts = (answer as { candidates?: { content?: { parts?: Json[] } }[] } | null)?.candidates?.[0]
    ?.content?.parts;
  for (const part of parts ?? []) {
    const inline = part.inlineData;
    if (isJson(inline) && typeof inline.data === 'string') {
      return { data: inline.data, mimeType: String(inline.mimeType ?? '') };
    }
  }
  return null;
}

interface FoundVideo {
  data: string | null;
  uri: string | null;
}

/** The video part of an interaction, wherever the answer nests it. */
export function findVideo(node: unknown): FoundVideo | null {
  if (Array.isArray(node)) {
    for (const entry of node) {
      const found = findVideo(entry);
      if (found) return found;
    }
    return null;
  }
  if (!isJson(node)) return null;
  if (node.type === 'video') {
    const data = typeof node.data === 'string' && node.data ? node.data : null;
    const uri = typeof node.uri === 'string' && node.uri ? node.uri : null;
    if (data || uri) return { data, uri };
  }
  for (const value of Object.values(node)) {
    const found = findVideo(value);
    if (found) return found;
  }
  return null;
}

function bufferStream(buffer: Buffer): ReadableStream<Uint8Array> {
  return new Blob([new Uint8Array(buffer)]).stream();
}

/** Waits until Google has stored the file, then opens it. Only the file id is taken from the answer. */
async function openFile(apiKey: string, uri: string): Promise<ReadableStream<Uint8Array>> {
  const id = /files\/([A-Za-z0-9_-]+)/.exec(uri)?.[1];
  if (!id) throw new AiMediaError('Google sent no usable video.', true);
  for (let attempt = 0; attempt < FILE_POLLS; attempt++) {
    const file = (await (
      await call(apiKey, `files/${id}`, null, FILE_TIMEOUT_MS, 'file status')
    ).json()) as { state?: string };
    if (file.state === 'FAILED') throw new AiMediaError('Google could not store the video.', true);
    if (!file.state || file.state === 'ACTIVE') {
      const response = await call(
        apiKey,
        `files/${id}:download?alt=media`,
        null,
        FILE_TIMEOUT_MS,
        'file download'
      );
      if (response.body) return response.body;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, FILE_POLL_MS));
  }
  throw new AiMediaError('The video was made, but could not be downloaded from Google.', true);
}

/** A refused download after a finished run still cost money. */
async function chargedAnyway<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AiMediaError && !error.charged) throw new AiMediaError(error.message, true);
    throw error;
  }
}

export const geminiMedia: AiMediaProvider = {
  id: 'gemini',
  voiceModel: () => getServerEnv().GEMINI_TTS_MODEL,
  clipModel: () => getServerEnv().GEMINI_VIDEO_MODEL,

  async makeVoice(apiKey, model, { script, voiceId, style, maxTokens }) {
    const response = await call(
      apiKey,
      `models/${encodeURIComponent(model)}:generateContent`,
      {
        contents: [{ role: 'user', parts: [{ text: script, speech_metadata: { style } }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          maxOutputTokens: maxTokens,
          speechConfig: { voiceConfig: { voice: voiceId } },
        },
      },
      VOICE_TIMEOUT_MS,
      'voice'
    );
    const answer: unknown = await response.json().catch(() => null);
    if (finishReason(answer) === 'MAX_TOKENS') {
      throw new AiMediaError(
        'The voice became too long and was cut off. Write numbers as words and take out pauses.',
        true
      );
    }
    const audio = findAudio(answer);
    if (!audio) {
      throw new AiMediaError('Google sent no voice for this text. Change the text and try again.', true);
    }
    const bytes = Buffer.from(audio.data, 'base64');
    if (bytes.toString('latin1', 0, 4) === 'RIFF') return bytes;
    const rate = Number(/rate=(\d+)/.exec(audio.mimeType)?.[1]) || 24_000;
    return pcmToWav(bytes, rate);
  },

  async makeClip(apiKey, model, { prompt, seconds, shape, reference }) {
    const response = await call(
      apiKey,
      'interactions',
      {
        model,
        input: reference
          ? [
              { type: 'image', data: reference.base64, mime_type: reference.mimeType },
              { type: 'text', text: prompt },
            ]
          : prompt,
        response_format: {
          type: 'video',
          duration: `${seconds}s`,
          aspect_ratio: shape === 'portrait' ? '9:16' : '16:9',
          resolution: '720p',
          delivery: 'uri',
        },
        background: false,
        store: false,
        stream: false,
      },
      CLIP_TIMEOUT_MS,
      'clip'
    );
    const video = findVideo(await response.json().catch(() => null));
    if (!video) {
      throw new AiMediaError(
        'Google made no video for this description. Change it and try again.',
        true
      );
    }
    if (video.data) return bufferStream(Buffer.from(video.data, 'base64'));
    return chargedAnyway(openFile(apiKey, video.uri!));
  },
};
