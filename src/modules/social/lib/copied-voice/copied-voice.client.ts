import { spokenRange } from '../ai-video/analyze-voice';
import { wavFile } from '../ai-video/wav-file';
import type { CopiedVoiceAnswer, CopiedVoiceRequest } from './copied-voice.worker';
import { SAMPLE_RATE } from './pocket-tts';

/** The voice maker only listens to this much. */
const LISTEN_SECONDS = 20;

/** The model reads Hindi letters only. Digits and signs would be left out without a word. */
export function isHindiText(text: string): boolean {
  return /\p{Script=Devanagari}/u.test(text) && !/[a-z\p{Nd}₹$€%&@+=/]/iu.test(text);
}

export async function decodeRecording(blob: Blob): Promise<AudioBuffer> {
  try {
    return await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(
      await blob.arrayBuffer()
    );
  } catch {
    throw new Error('This recording could not be read. Record it again.');
  }
}

/** The spoken part, mono: silence at the start is no help to copy a voice. */
export function spokenSample(recording: AudioBuffer): Float32Array {
  const channels = Array.from({ length: recording.numberOfChannels }, (_, index) =>
    recording.getChannelData(index)
  );
  const mono = channels[0].map(
    (_, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length
  );
  const { start } = spokenRange(mono, recording.sampleRate);
  const from = Math.floor(start * recording.sampleRate);
  return mono.slice(from, from + LISTEN_SECONDS * recording.sampleRate);
}

/** Speaks `text` in the voice of `recording`, on this computer. The answer is a WAV file. */
export async function speakInVoice(
  recording: Blob,
  text: string,
  onProgress: (progress: { share: number; text: string }) => void,
  signal: AbortSignal
): Promise<Blob> {
  const request: CopiedVoiceRequest = {
    recording: spokenSample(await decodeRecording(recording)),
    text,
  };
  signal.throwIfAborted();
  const worker = new Worker(new URL('./copied-voice.worker.ts', import.meta.url), {
    type: 'module',
  });
  try {
    const samples = await new Promise<Float32Array>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
      worker.onerror = () => reject(new Error('The voice maker did not start. Use a new Chrome.'));
      worker.onmessage = ({ data }: MessageEvent<CopiedVoiceAnswer>) => {
        if (data.type === 'progress') onProgress(data);
        else if (data.type === 'done') resolve(data.samples);
        else reject(new Error(data.message));
      };
      worker.postMessage(request, [request.recording.buffer]);
    });
    return wavFile(samples, SAMPLE_RATE);
  } finally {
    worker.terminate();
  }
}
