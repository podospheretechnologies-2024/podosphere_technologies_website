import { describe, expect, it } from 'vitest';
import { analyzeVoice, spokenRange } from './analyze-voice';
import { buildCaptions, sentencesBefore, spokenText, wordAt } from './captions';
import { parseHeadline } from './draw-frame';
import { timeLeft } from './talking-photo';
import { wavFile } from './wav-file';

const RATE = 24_000;

/** `parts`: seconds and loudness (0 = silence) of a 200 Hz tone. */
function tone(...parts: [seconds: number, volume: number][]): Float32Array {
  const samples: number[] = [];
  for (const [seconds, volume] of parts) {
    for (let i = 0; i < seconds * RATE; i++) {
      samples.push(Math.sin((2 * Math.PI * 200 * i) / RATE) * volume);
    }
  }
  return Float32Array.from(samples);
}

describe('mouth movement', () => {
  it('opens on sound and shuts in a pause', () => {
    const frames = analyzeVoice(tone([1, 0], [1, 0.5], [1, 0]), RATE, 30);
    expect(frames).toHaveLength(90);
    expect(frames[15].open).toBe(0);
    expect(frames[45].open).toBeGreaterThan(0.8);
    expect(frames[80].open).toBe(0);
  });

  it('stays shut for a silent file', () => {
    expect(analyzeVoice(new Float32Array(RATE), RATE, 30).every((f) => f.open === 0)).toBe(true);
  });

  it('finds where speech starts and ends', () => {
    const { start, end } = spokenRange(tone([0.5, 0], [1, 0.5], [0.5, 0]), RATE);
    expect(start).toBeCloseTo(0.5, 1);
    expect(end).toBeCloseTo(1.5, 1);
  });
});

describe('captions', () => {
  it('covers the whole script in order, inside the spoken time', () => {
    const script = 'Sirf ads chalana kaafi nahi. Har lead ka jawab time par, har din.';
    const cues = buildCaptions(script, { start: 0.4, end: 5 });
    expect(cues.map((cue) => cue.text).join(' ')).toBe(script);
    expect(cues[0].start).toBe(0.4);
    expect(cues.at(-1)!.end).toBeCloseTo(5);
    cues.slice(1).forEach((cue, index) => expect(cue.start).toBe(cues[index].end));
  });

  it('starts a new caption after a Hindi full stop', () => {
    const cues = buildCaptions('नमस्ते। आप कैसे हैं?', { start: 0, end: 2 });
    expect(cues.map((cue) => cue.text)).toEqual(['नमस्ते।', 'आप कैसे हैं?']);
  });

  it('does not leave one word alone', () => {
    const cues = buildCaptions('2027 mein poora system banaiye.', { start: 0, end: 2 });
    expect(cues.map((cue) => cue.text)).toEqual(['2027 mein poora', 'system banaiye.']);
  });

  it('leaves out delivery hints', () => {
    expect(spokenText('Ruko <short pause> suno')).toBe('Ruko suno');
    expect(buildCaptions('  ', { start: 0, end: 1 })).toEqual([]);
  });
});

describe('words and sentences', () => {
  const cues = buildCaptions('Ek hi team. Sab kuch.', { start: 1, end: 3 });

  it('follows the voice word by word', () => {
    expect(wordAt(cues[0], 1)).toBe(0);
    expect(wordAt(cues[0], cues[0].end - 0.01)).toBe(2);
    expect(wordAt(cues[0], 9)).toBe(2);
  });

  it('counts the sentences that are over', () => {
    expect(sentencesBefore(cues, 1)).toBe(0);
    expect(sentencesBefore(cues, cues[0].end)).toBe(1);
    expect(sentencesBefore(cues, 9)).toBe(2);
  });
});

describe('voice file for the presenter', () => {
  it('is a WAV that lasts as long as the video', async () => {
    const view = new DataView(await wavFile(Float32Array.of(0, 1, -2), 10, 1).arrayBuffer());
    expect(view.byteLength).toBe(44 + 10 * 2);
    expect(view.getUint32(24, true)).toBe(10);
    expect([view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)]).toEqual([
      32767, -32767, 0,
    ]);
  });

  it('tells the time that is left in plain words', () => {
    expect(timeLeft(20)).toBe('less than a minute left');
    expect(timeLeft(65)).toBe('about 1 minute left');
    expect(timeLeft(170)).toBe('about 3 minutes left');
  });
});

describe('headline', () => {
  it('marks the words between stars', () => {
    expect(parseHeadline('2027: *poora system*')).toEqual([
      { text: '2027:', highlight: false },
      { text: 'poora', highlight: true },
      { text: 'system', highlight: true },
    ]);
  });
});
