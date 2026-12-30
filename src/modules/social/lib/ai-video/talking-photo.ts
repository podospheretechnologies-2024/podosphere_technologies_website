import { wavFile } from './wav-file';

/**
 * Makes a photo speak, on this computer's own graphics card: lips, head and eyes follow the voice.
 * The work is done by Ampixa talkinghead (Apache-2.0), kept unchanged in `public/talkinghead`; its
 * models (about 170 MB) come from Hugging Face on the first use and stay in this browser.
 */
const ENGINE_URL = '/talkinghead/engine.js';
const ONNX_RUNTIME_URL =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.js';

interface EngineOptions {
  onStatus: (text: string) => void;
  onDownload: (done: number, total: number, cached: boolean) => void;
}

interface Engine {
  init(): Promise<void>;
  register(photo: Blob): Promise<void>;
  speak(audio: Blob, options: { onFrame: (frame: number, frames: number) => void }): Promise<Blob>;
}

interface EngineModule {
  Engine: new (options: EngineOptions) => Engine;
  checkBrowser(): string[];
}

export interface TalkingPhotoProgress {
  /** 0 to 1. */
  share: number;
  text: string;
}

const NEEDS_CHROME =
  'Real-looking presenters need a new Google Chrome or Edge on a computer with a graphics card. Pick a drawn presenter on this one.';
/** Share of the bar for getting ready; after the first time that is only a few seconds. */
const READY_SHARE = 0.15;

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('The presenter could not be loaded. Check your internet and try again.'));
    };
    document.head.append(script);
  });
}

let engine: Promise<Engine> | null = null;
let registered: Blob | null = null;
/** Where the first download is shown: also the video that waits for one that was stopped. */
let showProgress: (progress: TalkingPhotoProgress) => void = () => undefined;
/** The engine draws one video at a time. */
let queue: Promise<unknown> = Promise.resolve();

async function startEngine(): Promise<Engine> {
  if (!('gpu' in navigator)) throw new Error(NEEDS_CHROME);
  if (!('ort' in window)) await loadScript(ONNX_RUNTIME_URL);
  const url = new URL(ENGINE_URL, window.location.href).href;
  const { Engine, checkBrowser } = (await import(
    /* turbopackIgnore: true */ /* webpackIgnore: true */ url
  )) as EngineModule;
  const gpu = navigator.gpu as { requestAdapter(): Promise<object | null> };
  if (checkBrowser().length > 0 || !(await gpu.requestAdapter())) throw new Error(NEEDS_CHROME);
  const started = new Engine({
    onStatus: () => undefined,
    onDownload: (done, total, cached) => {
      if (cached || total === 0) return;
      showProgress({
        share: (done / total) * READY_SHARE,
        text: `Getting the presenter, only the first time: ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB`,
      });
    },
  });
  await started.init();
  return started;
}

export function timeLeft(seconds: number): string {
  if (seconds < 50) return 'less than a minute left';
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? 'about 1 minute left' : `about ${minutes} minutes left`;
}

async function speak(
  { photo, voice, seconds }: { photo: Blob; voice: AudioBuffer; seconds: number },
  onProgress: (progress: TalkingPhotoProgress) => void,
  signal: AbortSignal
): Promise<Blob> {
  signal.throwIfAborted();
  onProgress({ share: 0, text: 'Getting the presenter ready' });
  engine ??= startEngine();
  let talker: Engine;
  try {
    talker = await engine;
  } catch (error) {
    engine = null;
    throw error;
  }
  signal.throwIfAborted();
  if (registered !== photo) {
    registered = null;
    await talker.register(photo);
    registered = photo;
  }
  signal.throwIfAborted();
  onProgress({ share: READY_SHARE, text: 'The presenter listens to the voice' });
  let startedAt = 0;
  return talker.speak(wavFile(voice.getChannelData(0), voice.sampleRate, seconds), {
    onFrame: (frame, frames) => {
      // Thrown from here it also ends the engine's own loop.
      signal.throwIfAborted();
      // The first picture is slow: the graphics card is still getting ready.
      if (frame === 0) startedAt = performance.now();
      const perFrame = frame > 0 ? (performance.now() - startedAt) / frame : 0;
      onProgress({
        share: READY_SHARE + (1 - READY_SHARE) * ((frame + 1) / frames),
        text:
          frame < 5
            ? 'The presenter speaks'
            : `The presenter speaks, ${timeLeft((perFrame * (frames - frame)) / 1000)}`,
      });
    },
  });
}

/** An MP4 of `seconds` in which the person in the photo says `voice` and then stays quiet. */
export function makeTalkingPhoto(
  input: { photo: Blob; voice: AudioBuffer; seconds: number },
  onProgress: (progress: TalkingPhotoProgress) => void,
  signal: AbortSignal
): Promise<Blob> {
  showProgress = onProgress;
  const work = queue
    .then(() => speak(input, onProgress, signal))
    .catch((error: unknown) => {
      // After a fault on the graphics card the old engine is of no use; a new one starts next time.
      if (!signal.aborted) {
        engine = null;
        registered = null;
      }
      throw error;
    });
  queue = work.catch(() => undefined);
  return work;
}
