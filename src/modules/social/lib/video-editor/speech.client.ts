import {
  SPEECH_RATE,
  type SpeechMessage,
  type SpeechQuality,
  type SpeechRequest,
  type SpokenLanguage,
} from './speech-models';
import { tidyWords, type SubtitleWord } from './subtitles';

/** The accurate model needs a graphics card that the browser can use. */
export async function canListenAccurately(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<GpuAdapter | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return adapter?.features.has('shader-f16') ?? false;
}
interface GpuAdapter {
  features: ReadonlySet<string>;
}

async function toSpeechSamples(sound: AudioBuffer): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.ceil(sound.duration * SPEECH_RATE), SPEECH_RATE);
  const node = context.createBufferSource();
  node.buffer = sound;
  node.connect(context.destination);
  node.start();
  return (await context.startRendering()).getChannelData(0);
}

export type SpeechStep = { step: 'download'; share: number | null } | { step: 'listening' };

/** Words with the moment they are spoken. In a worker, so the page keeps answering. */
export async function listenToSpeech(
  sound: AudioBuffer,
  options: { quality: SpeechQuality; language: SpokenLanguage },
  onStep: (step: SpeechStep) => void,
  signal: AbortSignal
): Promise<SubtitleWord[]> {
  const samples = await toSpeechSamples(sound);
  signal.throwIfAborted();
  const worker = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      worker.onerror = (event) =>
        reject(new Error(event.message || 'Speech to text could not start'));
      worker.onmessage = ({ data }: MessageEvent<SpeechMessage>) => {
        if (data.type === 'download') {
          onStep({ step: 'download', share: data.total > 0 ? data.loaded / data.total : null });
        } else if (data.type === 'listening') {
          onStep({ step: 'listening' });
        } else if (data.type === 'done') {
          resolve(tidyWords(data.words, sound.duration));
        } else {
          reject(new Error(data.message));
        }
      };
      const request: SpeechRequest = { ...options, samples };
      worker.postMessage(request, [samples.buffer]);
    });
  } finally {
    // Gives the memory of the model back; the browser keeps the download.
    worker.terminate();
  }
}
