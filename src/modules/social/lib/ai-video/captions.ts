export interface CaptionCue {
  text: string;
  start: number;
  end: number;
}

const MAX_WORDS = 5;
const MAX_LETTERS = 30;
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
  if (/[.!?।…]$/.test(text)) return text.length + PAUSE_WEIGHT.stop;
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
  const chunks: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    const next = [...current, word].join(' ');
    if (current.length > 0 && (current.length >= MAX_WORDS || next.length > MAX_LETTERS)) {
      chunks.push(current.join(' '));
      current = [];
    }
    current.push(word);
    if (/[.!?।…]$/.test(word)) {
      chunks.push(current.join(' '));
      current = [];
    }
  }
  if (current.length > 0) chunks.push(current.join(' '));

  const total = chunks.reduce((sum, chunk) => sum + weight(chunk), 0);
  const length = Math.max(0, range.end - range.start);
  let at = range.start;
  return chunks.map((text) => {
    const start = at;
    at += (weight(text) / total) * length;
    return { text, start, end: at };
  });
}
