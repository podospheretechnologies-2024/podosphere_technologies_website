import { describe, expect, it } from 'vitest';
import { isHindiText } from './copied-voice.client';
import { readNpy, speechParts } from './pocket-tts';
import { loadTokenizer } from './tokenizer';

const bytes = (tag: number, content: number[]) => [tag, content.length, ...content];

/** A small SentencePiece model: pieces with their scores, then a field the reader has to skip. */
function model(pieces: [text: string, score: number][]): Uint8Array {
  return Uint8Array.from([
    ...pieces.flatMap(([text, score]) =>
      bytes(0x0a, [
        ...bytes(0x0a, [...new TextEncoder().encode(text)]),
        0x15,
        ...new Uint8Array(Float32Array.of(score).buffer),
      ])
    ),
    ...bytes(0x12, [0x08, 0x01]),
  ]);
}

describe('the pieces of a text', () => {
  const tokenize = loadTokenizer(
    model([
      ['▁आज', -1],
      ['▁', -2],
      ['दिन', -3],
      ['▁दिन', -1],
      ['<0xE0>', 0],
      ['<0xA4>', 0],
      ['<0x95>', 0],
    ])
  );

  it('are the most likely ones', () => {
    expect(tokenize('आज दिन')).toEqual([0, 3]);
  });

  it('fall back to bytes for a letter the model does not know', () => {
    expect(tokenize('आज क')).toEqual([0, 1, 4, 5, 6]);
  });
});

describe('what is spoken in one go', () => {
  const words = (text: string) => text.split(' ').map(Number);

  it('is a sentence without its punctuation', () => {
    expect(speechParts('नमस्ते! आप कैसे हैं? “बढ़िया”, धन्यवाद।', words)).toEqual([
      'नमस्ते',
      'आप कैसे हैं',
      'बढ़िया धन्यवाद',
    ]);
  });

  it('keeps a word whole that is typed with an invisible joiner', () => {
    expect(speechParts('क्\u200dया हाल', words)).toEqual(['क्या हाल']);
  });

  it('is never longer than the model can take, and loses no word', () => {
    const long = Array.from({ length: 130 }, () => 'शब्द').join(' ');
    const parts = speechParts(long, words);
    expect(parts.every((part) => words(part).length <= 50)).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });

  it('must be written in Hindi letters', () => {
    expect(isHindiText('आपकी वेबसाइट, दो हज़ार में!')).toBe(true);
    expect(isHindiText('आपकी website')).toBe(false);
    expect(isHindiText('साल 2027')).toBe(false);
    expect(isHindiText('सिर्फ २०० रुपये')).toBe(false);
    expect(isHindiText('पचास% छूट')).toBe(false);
    expect(isHindiText('Namaste')).toBe(false);
  });
});

describe('the start of every voice', () => {
  it('is read from its file', () => {
    const header =
      "{'descr': '<f4', 'fortran_order': False, 'shape': (1, 1, 2), }".padEnd(117) + '\n';
    const file = Uint8Array.from([
      ...[0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, header.length, 0],
      ...new TextEncoder().encode(header),
      ...new Uint8Array(Float32Array.of(0.5, -2).buffer),
    ]);
    expect(readNpy(file)).toEqual({ data: Float32Array.of(0.5, -2), shape: [1, 1, 2] });
  });
});
