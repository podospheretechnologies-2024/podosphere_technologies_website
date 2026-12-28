import { env, pipeline } from '@huggingface/transformers';
import { SPEECH_MODELS, type SpeechMessage, type SpeechRequest } from './speech-models';

interface Chunk {
  text: string;
  timestamp: [number, number | null];
}

const send = (message: SpeechMessage) => self.postMessage(message);

// The library would load its engine from a public CDN. Without a path it takes the copy that is
// built into our own app.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = undefined;
env.allowLocalModels = false;

self.onmessage = async ({ data }: MessageEvent<SpeechRequest>) => {
  try {
    const model = SPEECH_MODELS[data.quality];
    const files = new Map<string, { loaded: number; total: number }>();
    const listen = await pipeline('automatic-speech-recognition', model.id, {
      revision: model.revision,
      device: model.device,
      dtype: model.device === 'webgpu' ? 'q4f16' : 'q8',
      progress_callback: (progress) => {
        if (progress.status !== 'progress') return;
        files.set(progress.file, { loaded: progress.loaded, total: progress.total });
        const sum = (key: 'loaded' | 'total') =>
          [...files.values()].reduce((all, file) => all + file[key], 0);
        send({ type: 'download', loaded: sum('loaded'), total: sum('total') });
      },
    });
    send({ type: 'listening' });
    const answer = await listen(data.samples, {
      language: data.language,
      task: 'transcribe',
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    const { chunks = [] } = (Array.isArray(answer) ? answer[0] : answer) as { chunks?: Chunk[] };
    send({
      type: 'done',
      words: chunks.map(({ text, timestamp: [start, end] }) => ({
        text,
        start,
        end,
      })),
    });
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
