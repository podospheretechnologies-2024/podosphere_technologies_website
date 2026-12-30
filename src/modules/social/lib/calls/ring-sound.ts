/** Two short beeps every three seconds. */
const RING_EVERY_MS = 3_000;
const BEEPS = [0, 0.35];

/**
 * Rings until `signal` ends. One tab of this browser at a time: the next one takes over when it is
 * closed. Without an earlier click on the page the browser keeps it silent.
 */
export async function ringUntil(signal: AbortSignal): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.locks) return play(signal);
  await navigator.locks
    .request('podo-call-ring', { signal }, () => play(signal))
    // Ended while it waited for its turn.
    .catch(() => undefined);
}

async function play(signal: AbortSignal): Promise<void> {
  if (signal.aborted || typeof AudioContext === 'undefined') return;
  const context = new AudioContext();
  // Waits for the first click on the page when there was none.
  void context.resume().catch(() => undefined);
  const beep = () => {
    if (context.state !== 'running') return;
    for (const offset of BEEPS) {
      const at = context.currentTime + offset;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = 620;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.2, at + 0.03);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      tone.connect(volume).connect(context.destination);
      tone.start(at);
      tone.stop(at + 0.26);
    }
  };
  setTimeout(beep, 50);
  const timer = setInterval(beep, RING_EVERY_MS);
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
  clearInterval(timer);
  await context.close().catch(() => undefined);
}
