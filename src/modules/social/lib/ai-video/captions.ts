export interface CaptionCue {
  text: string;
  start: number;
  end: number;
}

const MAX_WORDS = 5;
const MAX_LETTERS = 30;
const ENDS_SENTENCE = /[.!?।…]$/;
/** A comma or full stop is heard as a pause, so it counts like some extra letters. */
const PAUSE_WEIGHT = { comma: 4, stop: 9 };

/** Removes the delivery hints the voice understands (`<short pause>`), which nobody should read. */
export function spokenText(script: string): string {
  return script
    .replace(/<[^<>]{1,40}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function weight(text: string): number {
  if (ENDS_SENTENCE.test(text)) return text.length + PAUSE_WEIGHT.stop;
  if (/[,;:–—-]$/.test(text)) return text.length + PAUSE_WEIGHT.comma;
  return text.length;
}

/**
 * Short captions spread over the spoken part of the voice. The voice service gives no word times, so
 * each caption gets time by its length; over a short reel this stays close to the voice.
 */
export function buildCaptions(
  script: string,
  range: { start: number; end: number }
): CaptionCue[] {
  const words = spokenText(script).split(' ').filter(Boolean);
  const chunks: string[][] = [];
  let current: string[] = [];
  const close = () => {
    if (current.length === 0) return;
    const before = chunks.at(-1);
    // One word alone flashes by: it takes a word over from the caption before it.
    if (current.length === 1 && before && before.length > 2 && !ENDS_SENTENCE.test(before.at(-1)!)) {
      current.unshift(before.pop()!);
    }
    chunks.push(current);
    current = [];
  };
  for (const word of words) {
    const letters = [...current, word].join(' ').length;
    if (current.length >= MAX_WORDS || letters > MAX_LETTERS) close();
    current.push(word);
    if (ENDS_SENTENCE.test(word)) close();
  }
  close();
  const texts = chunks.map((chunk) => chunk.join(' '));

  const total = texts.reduce((sum, chunk) => sum + weight(chunk), 0);
  const length = Math.max(0, range.end - range.start);
  let at = range.start;
  return texts.map((text) => {
    const start = at;
    at += (weight(text) / total) * length;
    return { text, start, end: at };
  });
}

/** Which word of the caption is being said, by the same estimate as above. */
export function wordAt(cue: CaptionCue, time: number): number {
  const words = cue.text.split(' ');
  const total = words.reduce((sum, word) => sum + weight(word), 0);
  const share = (time - cue.start) / Math.max(0.001, cue.end - cue.start);
  let at = 0;
  for (let index = 0; index < words.length; index++) {
    at += weight(words[index]) / total;
    if (share < at) return index;
  }
  return words.length - 1;
}

/** How many sentences are over; the picture moves closer and back between them, like a cut. */
export function sentencesBefore(cues: CaptionCue[], time: number): number {
  return cues.filter((cue) => cue.end <= time && ENDS_SENTENCE.test(cue.text)).length;
}
