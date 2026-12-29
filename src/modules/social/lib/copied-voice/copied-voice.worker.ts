import { PocketTts, readNpy, type ModelName, type Models, type OrtModule } from './pocket-tts';

/** Runs apart from the page, so the page does not freeze while the voice is made. */
const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
/** Pinned, so that a later upload can never change what runs here. */
const MODELS =
  'https://huggingface.co/saryps-labs/pocket-tts-hindi/resolve/6bff9c1e776bb90c68dd05c2467c62d1ecdf1b51/onnx/';
const CACHE = 'copied-voice-6bff9c1';
const FILES: Record<ModelName, string> = {
  encoder: 'mimi_encoder.onnx',
  text: 'text_conditioner.onnx',
  main: 'flow_lm_main_int8.onnx',
  flow: 'flow_lm_flow_int8.onnx',
  decoder: 'mimi_decoder_int8.onnx',
};
const TOTAL_BYTES = 240e6;

export interface CopiedVoiceRequest {
  recording: Float32Array;
  text: string;
}
export type CopiedVoiceAnswer =
  | { type: 'progress'; share: number; text: string }
  | { type: 'done'; samples: Float32Array }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CopiedVoiceRequest>) => void) | null;
  postMessage(answer: CopiedVoiceAnswer, transfer?: Transferable[]): void;
};

let loadedBytes = 0;

async function load(name: string): Promise<Uint8Array> {
  const url = MODELS + name;
  const cache = await caches.open(CACHE).catch(() => null);
  const kept = await cache?.match(url);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error('The voice maker could not be loaded.');
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loadedBytes += value.length;
    scope.postMessage({
      type: 'progress',
      share: Math.min(0.5, (loadedBytes / TOTAL_BYTES) * 0.5),
      text: `Getting the voice maker, only the first time: ${Math.round(loadedBytes / 1e6)} of about ${TOTAL_BYTES / 1e6} MB`,
    });
  }
  const file = new Blob(parts);
  // A full disk only means that it is loaded again next time.
  await cache?.put(url, new Response(file)).catch(() => undefined);
  return new Uint8Array(await file.arrayBuffer());
}

async function start(): Promise<PocketTts> {
  const url = `${RUNTIME}ort.wasm.min.mjs`;
  const ort = (await import(
    /* turbopackIgnore: true */ /* webpackIgnore: true */ url
  )) as OrtModule;
  ort.env.wasm.wasmPaths = RUNTIME;
  ort.env.wasm.numThreads = 1;
  const models = {} as Models;
  // One after the other: all at once would need twice the memory.
  for (const [name, file] of Object.entries(FILES) as [ModelName, string][]) {
    models[name] = await ort.InferenceSession.create(await load(file), {
      executionProviders: ['wasm'],
    });
  }
  return new PocketTts(
    ort,
    models,
    await load('tokenizer.model'),
    readNpy(await load('bos_before_voice.npy'))
  );
}

let started: Promise<PocketTts> | null = null;

scope.onmessage = async ({ data }) => {
  try {
    scope.postMessage({ type: 'progress', share: 0, text: 'Getting the voice maker ready' });
    started ??= start();
    const maker = await started.catch((error: unknown) => {
      started = null;
      throw error;
    });
    scope.postMessage({ type: 'progress', share: 0.5, text: 'Listening to the recording' });
    const voice = await maker.listen(data.recording);
    const samples = await maker.speak(data.text, voice, (share) =>
      scope.postMessage({
        type: 'progress',
        share: 0.55 + share * 0.45,
        text: 'Speaking your text',
      })
    );
    if (samples.length === 0) throw new Error('Write the text in Hindi letters.');
    scope.postMessage({ type: 'done', samples }, [samples.buffer]);
  } catch (error) {
    scope.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : 'The voice could not be made.',
    });
  }
};
