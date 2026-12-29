import { env } from 'transformers-src/env.js';
import {
  MODEL_CLASS_TO_NAME_MAPPING,
  MODEL_NAME_TO_CLASS_MAPPING,
  MODEL_TYPE_MAPPING,
} from 'transformers-src/models/modeling_utils.js';
import { MODEL_TYPES } from 'transformers-src/models/session_config.js';
import { WhisperFeatureExtractor } from 'transformers-src/models/whisper/feature_extraction_whisper.js';
import { WhisperForConditionalGeneration } from 'transformers-src/models/whisper/modeling_whisper.js';
import { WhisperTokenizer } from 'transformers-src/models/whisper/tokenization_whisper.js';
import { AutomaticSpeechRecognitionPipeline } from 'transformers-src/pipelines/automatic-speech-recognition.js';
import { Processor } from 'transformers-src/processing_utils.js';

/*
 * Speech to text with Whisper, from the library's own files. Its `pipeline()` would do the same, but
 * brings along the code of the 200 other kinds of models it knows. `transformers-src` is set in
 * next.config.ts.
 */

// The library notes this for every kind of model it knows; here there is one.
const NAME = 'WhisperForConditionalGeneration';
MODEL_TYPE_MAPPING.set(NAME, MODEL_TYPES.Seq2Seq);
MODEL_NAME_TO_CLASS_MAPPING.set(NAME, WhisperForConditionalGeneration);
MODEL_CLASS_TO_NAME_MAPPING.set(WhisperForConditionalGeneration, NAME);

// The library would load its engine from a public CDN. Without a path it takes the copy that is
// built into our own app.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = undefined;
env.allowLocalModels = false;

export interface WhisperProgress {
  status: string;
  file: string;
  loaded: number;
  total: number;
}

export async function loadWhisper(
  id: string,
  options: {
    revision: string;
    device: 'webgpu' | 'wasm';
    dtype: string;
    progress_callback: (progress: WhisperProgress) => void;
  }
) {
  const [model, tokenizer, feature_extractor] = await Promise.all([
    WhisperForConditionalGeneration.from_pretrained(id, options),
    WhisperTokenizer.from_pretrained(id, options),
    WhisperFeatureExtractor.from_pretrained(id, options),
  ]);
  return new AutomaticSpeechRecognitionPipeline({
    task: 'automatic-speech-recognition',
    model,
    tokenizer,
    processor: new Processor({}, { feature_extractor }, null),
  });
}
