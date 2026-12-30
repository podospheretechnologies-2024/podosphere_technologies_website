/** Calls `tick` every `ms`, also while the page is in the background. Returns the stop. */
export function startTicker(ms: number, tick: () => void): () => void {
  if (typeof Worker === 'undefined') {
    const timer = setInterval(tick, ms);
    return () => clearInterval(timer);
  }
  const worker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = tick;
  worker.postMessage(ms);
  return () => worker.terminate();
}
