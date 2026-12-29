import type * as Ort from 'onnxruntime-common';
import { loadTokenizer } from './tokenizer';

/**
 * Speaks Hindi in the voice of a recording: Pocket TTS Hindi by Saryps Labs (CC BY 4.0), built on
 * Kyutai's Pocket TTS. The way its five models work together follows pocket-tts-js (MIT, Copyright
 * (c) 2026 vlapky) and PocketTTS.cpp (MIT, Copyright (c) 2026 VolgaGerm).
 */
export const SAMPLE_RATE = 24_000;
const LATENT = 32;
const CONDITIONING = 1024;
/** Settings the makers used in their own tests. */
const TEMPERATURE = 0.3;
const END_THRESHOLD = -1;
/** 12.5 frames a second: no sentence is longer than 40 seconds. */
const MAX_FRAMES = 500;
const FRAMES_AFTER_END = 2;
const FRAMES_PER_DECODE = 12;
const MAX_TOKENS = 50;
const PAUSE_SECONDS = 0.28;

export type OrtModule = typeof Ort;
export type ModelName = 'encoder' | 'text' | 'main' | 'flow' | 'decoder';
export type Models = Record<ModelName, Ort.InferenceSession>;
type Tensors = Record<string, Ort.Tensor>;

/** The model learned Hindi letters without punctuation; pauses are put in between instead. */
export function speechParts(text: string, tokenize: (text: string) => number[]): string[] {
  const parts: string[] = [];
  // Some Hindi keyboards put invisible joiners inside a word.
  for (const sentence of text.replace(/[\u200c\u200d]/g, '').split(/[.!?।॥\n]+/)) {
    let part: string[] = [];
    // After a comma is the best place to split a sentence that is too long.
    for (const phrase of sentence.split(/[,;:–—]+/)) {
      for (const word of phrase
        .replace(/[^\p{L}\p{M}\s]/gu, ' ')
        .split(/\s+/)
        .filter(Boolean)) {
        if (part.length > 0 && tokenize([...part, word].join(' ')).length > MAX_TOKENS) {
          parts.push(part.join(' '));
          part = [];
        }
        part.push(word);
      }
      if (tokenize(part.join(' ')).length > MAX_TOKENS * 0.7) {
        parts.push(part.join(' '));
        part = [];
      }
    }
    if (part.length > 0) parts.push(part.join(' '));
  }
  return parts;
}

/** Reads a `.npy` file of 32-bit numbers. */
export function readNpy(bytes: Uint8Array): { data: Float32Array; shape: number[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wide = bytes[6] > 1;
  const start = wide ? 12 : 10;
  const length = wide ? view.getUint32(8, true) : view.getUint16(8, true);
  const header = new TextDecoder().decode(bytes.subarray(start, start + length));
  const shape = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1];
  if (!shape || !header.includes("'<f4'")) throw new Error('A voice file is damaged.');
  return {
    data: new Float32Array(bytes.slice(start + length).buffer),
    shape: shape
      .split(',')
      .filter((part) => part.trim())
      .map(Number),
  };
}

function normalRandom(): number {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

export class PocketTts {
  private readonly tokenize: (text: string) => number[];

  constructor(
    private readonly ort: OrtModule,
    private readonly models: Models,
    tokenizerModel: Uint8Array,
    /** Goes in front of every voice. */
    private readonly beforeVoice: { data: Float32Array; shape: number[] }
  ) {
    this.tokenize = loadTokenizer(tokenizerModel);
  }

  /** What a model remembers between two runs, empty. */
  private emptyMemory(session: Ort.InferenceSession): Tensors {
    const memory: Tensors = {};
    for (const input of session.inputMetadata) {
      if (!input.isTensor || !input.name.startsWith('state_')) continue;
      // A length that is still open has a name, or -1 read as an unsigned number.
      const shape = input.shape.map((size) =>
        typeof size === 'number' && size < 0xffffffff ? size : 0
      );
      const size = shape.reduce((product, length) => product * length, 1);
      const Data = {
        int64: BigInt64Array,
        bool: Uint8Array,
        float16: Uint16Array,
        float32: Float32Array,
      }[input.type as string];
      if (!Data) throw new Error(`Unknown number type ${input.type}`);
      memory[input.name] = new this.ort.Tensor(
        input.type as 'float32',
        new Data(size) as never,
        shape
      );
    }
    return memory;
  }

  /** One run; the memory for the next run comes back in the same order as it went in. */
  private async step(
    session: Ort.InferenceSession,
    inputs: Tensors,
    memory: Tensors
  ): Promise<{ result: Ort.InferenceSession.ReturnType; memory: Tensors }> {
    const result = await session.run({ ...inputs, ...memory });
    const outputs = session.outputNames.filter((name) => name.startsWith('out_state_'));
    const next: Tensors = {};
    Object.keys(memory).forEach((name, index) => {
      next[name] = result[outputs[index]];
    });
    return { result, memory: next };
  }

  private floats(data: Float32Array, shape: number[]): Ort.Tensor {
    return new this.ort.Tensor('float32', data, shape);
  }

  /** Listens to a recording (mono, 24 kHz) and remembers its voice. */
  async listen(recording: Float32Array): Promise<Tensors> {
    const { encoder, main } = this.models;
    const heard = await encoder.run({
      [encoder.inputNames[0]]: this.floats(recording, [1, 1, recording.length]),
    });
    const voice = heard[encoder.outputNames[0]].data as Float32Array;
    const { data: before } = this.beforeVoice;
    const all = new Float32Array(before.length + voice.length);
    all.set(before);
    all.set(voice, before.length);
    const { memory } = await this.step(
      main,
      {
        sequence: this.floats(new Float32Array(0), [1, 0, LATENT]),
        text_embeddings: this.floats(all, [1, all.length / CONDITIONING, CONDITIONING]),
      },
      this.emptyMemory(main)
    );
    return memory;
  }

  private async speakPart(text: string, voice: Tensors): Promise<Float32Array[]> {
    const { text: reader, main, flow, decoder } = this.models;
    const tokens = this.tokenize(text);
    const read = await reader.run({
      [reader.inputNames[0]]: new this.ort.Tensor(
        'int64',
        BigInt64Array.from(tokens, (token) => BigInt(token)),
        [1, tokens.length]
      ),
    });
    const words = read[reader.outputNames[0]].data as Float32Array;
    let { memory } = await this.step(
      main,
      {
        sequence: this.floats(new Float32Array(0), [1, 0, LATENT]),
        text_embeddings: this.floats(words, [1, words.length / CONDITIONING, CONDITIONING]),
      },
      voice
    );
    let decoderMemory = this.emptyMemory(decoder);
    const nothing = this.floats(new Float32Array(0), [1, 0, CONDITIONING]);
    const sound: Float32Array[] = [];
    let last = new Float32Array(LATENT).fill(NaN);
    let waiting: number[] = [];
    let endsAt = MAX_FRAMES;
    for (let frame = 0; frame < endsAt; frame++) {
      const main1 = await this.step(
        main,
        { sequence: this.floats(last, [1, 1, LATENT]), text_embeddings: nothing },
        memory
      );
      memory = main1.memory;
      const { conditioning, eos_logit: end } = main1.result;
      if (endsAt === MAX_FRAMES && Number(end.data[0]) > END_THRESHOLD) {
        endsAt = Math.min(MAX_FRAMES, frame + 1 + FRAMES_AFTER_END);
      }
      const noise = Float32Array.from(
        { length: LATENT },
        () => normalRandom() * Math.sqrt(TEMPERATURE)
      );
      const direction = await flow.run({
        c: conditioning,
        s: this.floats(Float32Array.of(0), [1, 1]),
        t: this.floats(Float32Array.of(1), [1, 1]),
        x: this.floats(noise, [1, LATENT]),
      });
      const move = direction[flow.outputNames[0]].data as Float32Array;
      last = noise.map((value, index) => value + move[index]);
      waiting.push(...last);
      if (waiting.length === FRAMES_PER_DECODE * LATENT || frame === endsAt - 1) {
        const decoded = await this.step(
          decoder,
          { latent: this.floats(Float32Array.from(waiting), [1, waiting.length / LATENT, LATENT]) },
          decoderMemory
        );
        decoderMemory = decoded.memory;
        sound.push(new Float32Array(decoded.result[decoder.outputNames[0]].data as Float32Array));
        waiting = [];
      }
    }
    return sound;
  }

  async speak(
    text: string,
    voice: Tensors,
    onProgress: (share: number) => void
  ): Promise<Float32Array> {
    const parts = speechParts(text, this.tokenize);
    const sound: Float32Array[] = [];
    for (const [index, part] of parts.entries()) {
      if (index > 0) sound.push(new Float32Array(Math.round(PAUSE_SECONDS * SAMPLE_RATE)));
      sound.push(...(await this.speakPart(part, voice)));
      onProgress((index + 1) / parts.length);
    }
    const all = new Float32Array(sound.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of sound) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }
}
