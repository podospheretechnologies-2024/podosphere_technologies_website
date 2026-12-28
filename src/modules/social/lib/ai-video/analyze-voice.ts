/** What the presenter's mouth does in one video frame. Both values run from 0 to 1. */
export interface MouthFrame {
  /** How far the mouth is open. */
  open: number;
  /** 0 = round lips ("oo"), 1 = wide lips ("ee", "s"). */
  wide: number;
}

const SILENCE = 0.04;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Loudness and share of high tones of one stretch of sound. */
function measure(samples: Float32Array, from: number, to: number) {
  let energy = 0;
  let crossings = 0;
  for (let i = from; i < to; i++) {
    energy += samples[i] * samples[i];
    if (i > from && samples[i] >= 0 !== samples[i - 1] >= 0) crossings++;
  }
  const count = Math.max(1, to - from);
  return { loudness: Math.sqrt(energy / count), crossings: crossings / count };
}

/**
 * Mouth movement for every video frame, read from the voice itself: loudness opens the mouth, bright
 * sounds (many zero crossings) make the lips wide. No service and no language model is needed, so it
 * works the same for Hindi, Hinglish and English.
 */
export function analyzeVoice(samples: Float32Array, sampleRate: number, fps: number): MouthFrame[] {
  const frames = Math.ceil((samples.length / sampleRate) * fps);
  const raw = Array.from({ length: frames }, (_, frame) => {
    const from = Math.floor((frame / fps) * sampleRate);
    const to = Math.min(samples.length, Math.floor(((frame + 1) / fps) * sampleRate));
    return measure(samples, from, to);
  });

  // The 90th percentile, so that one loud word does not keep the mouth nearly shut everywhere else.
  const sorted = raw.map((entry) => entry.loudness).sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.9)] || 1;

  let open = 0;
  let wide = 0.5;
  return raw.map(({ loudness, crossings }) => {
    const level = loudness / loud;
    const targetOpen = level < SILENCE ? 0 : clamp01(Math.pow(level, 0.7));
    const targetWide =
      level < SILENCE ? 0.5 : clamp01(((crossings * sampleRate) / 2 - 300) / 2200);
    // Lips open fast and close a little slower, like real ones.
    open += (targetOpen - open) * (targetOpen > open ? 0.75 : 0.5);
    wide += (targetWide - wide) * 0.45;
    return { open: open < 0.02 ? 0 : open, wide };
  });
}

/** First and last moment (seconds) with sound, so captions do not run over silence. */
export function spokenRange(
  samples: Float32Array,
  sampleRate: number
): { start: number; end: number } {
  const step = Math.max(1, Math.floor(sampleRate / 50));
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const floor = peak * 0.05;
  let first = -1;
  let last = -1;
  for (let from = 0; from < samples.length; from += step) {
    const { loudness } = measure(samples, from, Math.min(samples.length, from + step));
    if (loudness > floor) {
      if (first < 0) first = from;
      last = from + step;
    }
  }
  const duration = samples.length / sampleRate;
  return first < 0
    ? { start: 0, end: duration }
    : { start: first / sampleRate, end: Math.min(duration, last / sampleRate) };
}
