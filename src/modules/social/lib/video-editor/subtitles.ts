export interface SubtitleWord {
  text: string;
  /** Seconds in the video. */
  start: number;
  end: number;
}

/** What is on screen at one time. The words carry the times, so a style can follow the voice. */
export interface SubtitleCue {
  id: string;
  words: SubtitleWord[];
  start: number;
  end: number;
}

const MAX_LETTERS = 34;
/** A pause this long starts a new subtitle. */
const PAUSE_SECONDS = 0.7;
/** A shorter gap stays covered, so subtitles do not flicker between two words. */
const HOLD_SECONDS = 0.8;
const MIN_WORD_SECONDS = 0.08;
/** People can read about this many words in a second. */
const READING_WORDS_PER_SECOND = 2.6;
const STOP_AT_END = /[.!?।…]["'”’)]*$/;
/** Their full stop is part of the word: "Rs. 500". */
const SHORT_FORM = /^(rs|no|nos|mr|mrs|ms|dr|st|vs|approx|pvt|ltd)\.$/i;

function cueOf(
  words: SubtitleWord[],
  start = words[0].start,
  end = words.at(-1)!.end
): SubtitleCue {
  return { id: crypto.randomUUID(), words, start, end };
}

export function cueText(cue: SubtitleCue): string {
  return cue.words.map((word) => word.text).join(' ');
}

function endsSentence(word: string): boolean {
  return STOP_AT_END.test(word) && !SHORT_FORM.test(word);
}

/** A comma or full stop is heard as a pause, so it counts like some extra letters. */
function weight(word: string): number {
  if (endsSentence(word)) return word.length + 9;
  if (/[,;:–—-]$/.test(word)) return word.length + 4;
  return word.length + 1;
}

/** Gives each word time by its length. Used where nothing measured when a word is spoken. */
export function spreadWords(text: string, start: number, end: number): SubtitleWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, word) => sum + weight(word), 0);
  let at = start;
  return words.map((word) => {
    const from = at;
    at += (weight(word) / total) * (end - start);
    return { text: word, start: from, end: at };
  });
}

/** Groups words into subtitles of at most `maxWords`, never across a sentence or a long pause. */
export function groupWords(words: SubtitleWord[], maxWords: number): SubtitleCue[] {
  const groups: SubtitleWord[][] = [];
  let current: SubtitleWord[] = [];
  let sentenceStart = true;
  const close = () => {
    if (current.length === 0) return;
    const before = groups.at(-1);
    // One word alone flashes by: it takes a word over from the subtitle before it.
    if (current.length === 1 && maxWords > 2 && !sentenceStart && before && before.length > 2) {
      current.unshift(before.pop()!);
    }
    groups.push(current);
    sentenceStart = false;
    current = [];
  };
  for (const word of words) {
    const last = current.at(-1);
    const paused = last !== undefined && word.start - last.end > PAUSE_SECONDS;
    const letters = [...current, word].reduce((sum, { text }) => sum + text.length + 1, 0);
    if (paused || current.length >= maxWords || (last && letters > MAX_LETTERS)) {
      close();
      if (paused) sentenceStart = true;
    }
    current.push(word);
    if (endsSentence(word.text)) {
      close();
      sentenceStart = true;
    }
  }
  close();
  return groups.map((group, index) => {
    const next = groups[index + 1]?.[0].start;
    const end = Math.max(...group.map((word) => word.end));
    return cueOf(
      group,
      group[0].start,
      next !== undefined && next - end < HOLD_SECONDS ? next : end
    );
  });
}

/** The same words for a style that shows more or fewer of them at once. */
export function regroup(cues: SubtitleCue[], maxWords: number): SubtitleCue[] {
  return groupWords(
    cues.flatMap((cue) => cue.words).sort((a, b) => a.start - b.start),
    maxWords
  );
}

export function setCueText(cue: SubtitleCue, text: string): SubtitleCue {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === cue.words.length) {
    return { ...cue, words: cue.words.map((word, index) => ({ ...word, text: words[index] })) };
  }
  return { ...cue, words: spreadWords(text, cue.start, cue.end) };
}

/** Moves or stretches a subtitle; its words keep their share of the time. */
export function setCueTimes(cue: SubtitleCue, start: number, end: number): SubtitleCue {
  const length = Math.max(MIN_WORD_SECONDS, cue.end - cue.start);
  const to = Math.max(end, start + 0.2);
  const move = (time: number) => start + ((time - cue.start) / length) * (to - start);
  return {
    ...cue,
    start,
    end: to,
    words: cue.words.map((word) => ({ ...word, start: move(word.start), end: move(word.end) })),
  };
}

/** What a post says, without what nobody reads aloud: links, hashtags, handles, emoji, bullets. */
export function plainScript(text: string): string {
  return (
    text
      .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
      .replace(/[#@][\p{L}\p{M}\p{N}_.]+/gu, ' ')
      .replace(
        /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\u20E3]/gu,
        ' '
      )
      .split('\n')
      .map((line) => line.replace(/^[\s•▪◦–—*-]+/, '').trim())
      // Something to read, not a line of dots.
      .filter((line) => /[\p{L}\p{N}]/u.test(line))
      // A line is a thought of its own, also without a full stop.
      .map((line) => (/[.!?।…,;:]$/.test(line) ? line : `${line}.`))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Whole sentences from the start, as many as people can read in that time. */
export function fitToSeconds(script: string, seconds: number): string {
  const max = Math.max(3, Math.floor(seconds * READING_WORDS_PER_SECOND));
  const words = script.split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.join(' ');
  const lastStop = words.slice(0, max).findLastIndex(endsSentence);
  return words.slice(0, lastStop < 0 ? max : lastStop + 1).join(' ');
}

/** Subtitles for text that nobody speaks, or for a script read out in `range`. */
export function cuesFromText(
  text: string,
  range: { start: number; end: number },
  maxWords: number
): SubtitleCue[] {
  return text.trim() ? groupWords(spreadWords(text, range.start, range.end), maxWords) : [];
}

/** Speech recognition can give words without an end, out of order or on top of each other. */
export function tidyWords(
  words: { text: string; start: number | null; end: number | null }[],
  seconds: number
): SubtitleWord[] {
  const out: SubtitleWord[] = [];
  words.forEach(({ text, start, end }, index) => {
    const word = text.trim();
    if (!word) return;
    const before = out.at(-1);
    // Punctuation on its own belongs to the word before it.
    if (before && !/[\p{L}\p{N}]/u.test(word)) {
      before.text += word;
      return;
    }
    const from = Math.max(start ?? 0, before?.end ?? 0, 0);
    if (from > seconds - MIN_WORD_SECONDS) return;
    // One wrong end must not push away the words after it.
    const next = words.slice(index + 1).find((entry) => entry.text.trim())?.start ?? seconds;
    const until = Math.min(seconds, next > from ? next : seconds);
    const to = Math.min(until, end ?? from + 0.3);
    out.push({ text: word, start: from, end: Math.max(to, from + MIN_WORD_SECONDS) });
  });
  return out;
}

/** Of two at the same time, the one that started last. */
export function cueAt(cues: SubtitleCue[], time: number): SubtitleCue | undefined {
  return cues.findLast((cue) => time >= cue.start && time < cue.end);
}
