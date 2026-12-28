/*
 * Speech to text runs in the browser of the person who edits: it costs nothing and the video never
 * leaves the computer. The models are OpenAI's Whisper (MIT licence) in the browser format of
 * Hugging Face, kept at one version so nobody can change them under us.
 */
export type SpeechQuality = 'accurate' | 'light';

export interface SpeechModel {
  id: string;
  revision: string;
  device: 'webgpu' | 'wasm';
  /** Download, once per browser. */
  megabytes: number;
}

export const SPEECH_MODELS: Record<SpeechQuality, SpeechModel> = {
  accurate: {
    id: 'onnx-community/whisper-large-v3-turbo_timestamped',
    revision: 'b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a',
    device: 'webgpu',
    megabytes: 570,
  },
  light: {
    id: 'onnx-community/whisper-small_timestamped',
    revision: '65caa70f294b46e1c33ff820aae6b16d048ab818',
    device: 'wasm',
    megabytes: 250,
  },
};

export type SpokenLanguage = 'hindi' | 'english';

export interface SpeechRequest {
  quality: SpeechQuality;
  language: SpokenLanguage;
  /** One channel, 16,000 samples a second. */
  samples: Float32Array;
}

export type SpeechMessage =
  | { type: 'download'; loaded: number; total: number }
  | { type: 'listening' }
  | { type: 'done'; words: { text: string; start: number | null; end: number | null }[] }
  | { type: 'error'; message: string };

export const SPEECH_RATE = 16_000;
