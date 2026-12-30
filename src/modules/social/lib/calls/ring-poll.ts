import { CALL_POLL_HIDDEN_MS, CALL_POLL_MS } from '../../config/whatsapp-calls';
import type { RingingCall } from '../../types/whatsapp-calls';
import { callsApi } from './calls.client';
import { startTicker } from './ticker';

const TICK_MS = 1_000;
/** The clock of a tick is never exact. */
const SLACK_MS = 200;

/** Asks again only when neither this tab nor another one has asked lately. */
export function isDue(now: number, lastAt: number, hidden: boolean): boolean {
  return now - lastAt >= (hidden ? CALL_POLL_HIDDEN_MS : CALL_POLL_MS) - SLACK_MS;
}

/**
 * Tells `onRings` which calls ring for this person, as long as a page is open. The tabs of one browser
 * share the answers, so more tabs do not ask more. Returns the stop.
 */
export function watchRings(onRings: (rings: RingingCall[]) => void): () => void {
  const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('podo-calls');
  let lastAt = 0;
  let asking = false;
  let stopped = false;

  if (tabs) {
    tabs.onmessage = ({ data }: MessageEvent<RingingCall[]>) => {
      lastAt = Date.now();
      onRings(data);
    };
  }
  async function ask() {
    if (asking || !isDue(Date.now(), lastAt, document.hidden)) return;
    asking = true;
    // Also when it fails, so that a server in trouble is not asked every second.
    lastAt = Date.now();
    try {
      const rings = await callsApi.ringing();
      if (stopped) return;
      onRings(rings);
      tabs?.postMessage(rings);
    } catch {
      // The next one may work. A call that rings stays on the screen until then.
    } finally {
      asking = false;
    }
  }
  void ask();
  const stopTicker = startTicker(TICK_MS, () => void ask());
  return () => {
    stopped = true;
    stopTicker();
    tabs?.close();
  };
}
