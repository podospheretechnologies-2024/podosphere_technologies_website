/*
 * The parts of @huggingface/transformers that subtitles need, by file (see `whisper.ts`). The package
 * has types for its whole build only, so these cover just what we call.
 */
declare module 'transformers-src/env.js' {
  export const env: {
    allowLocalModels: boolean;
    backends: { onnx: { wasm?: { wasmPaths?: string } } };
  };
}

declare module 'transformers-src/models/session_config.js' {
  export const MODEL_TYPES: { Seq2Seq: number };
}

declare module 'transformers-src/models/modeling_utils.js' {
  export const MODEL_TYPE_MAPPING: Map<string, number>;
  export const MODEL_NAME_TO_CLASS_MAPPING: Map<string, unknown>;
  export const MODEL_CLASS_TO_NAME_MAPPING: Map<unknown, string>;
}

declare module 'transformers-src/models/whisper/modeling_whisper.js' {
  export const WhisperForConditionalGeneration: {
    from_pretrained(model: string, options: object): Promise<object>;
  };
}

declare module 'transformers-src/models/whisper/feature_extraction_whisper.js' {
  export const WhisperFeatureExtractor: {
    from_pretrained(model: string, options: object): Promise<object>;
  };
}

declare module 'transformers-src/models/whisper/tokenization_whisper.js' {
  export const WhisperTokenizer: {
    from_pretrained(model: string, options: object): Promise<object>;
  };
}

declare module 'transformers-src/processing_utils.js' {
  export const Processor: new (
    config: object,
    components: { feature_extractor: object },
    chatTemplate: null
  ) => object;
}

declare module 'transformers-src/pipelines/automatic-speech-recognition.js' {
  export interface SpeechOptions {
    language: string;
    task: 'transcribe';
    return_timestamps: 'word';
    chunk_length_s: number;
    stride_length_s: number;
  }
  export interface SpeechAnswer {
    text: string;
    chunks?: { text: string; timestamp: [number, number | null] }[];
  }
  /** What it makes can be called like a function. */
  export const AutomaticSpeechRecognitionPipeline: new (parts: {
    task: 'automatic-speech-recognition';
    model: object;
    tokenizer: object;
    processor: object;
  }) => (samples: Float32Array, options: SpeechOptions) => Promise<SpeechAnswer | SpeechAnswer[]>;
}
