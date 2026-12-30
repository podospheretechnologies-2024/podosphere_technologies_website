'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveCall, type CallWith, type LiveCallState } from '../../lib/calls/call-client';
import { takeCallRequests } from '../../lib/calls/call-request';
import { callsApi } from '../../lib/calls/calls.client';
import { watchRings } from '../../lib/calls/ring-poll';
import { ringUntil } from '../../lib/calls/ring-sound';
import type { RingingCall } from '../../types/whatsapp-calls';
import { LiveCallCard, RingCard } from './call-cards';

const NOTE_MS = 8_000;

/** Calls to and from the clients' WhatsApp numbers, on every page of the workspace. */
export function CallCenter() {
  const [rings, setRings] = useState<RingingCall[]>([]);
  /** Answered or declined here; the next answer of the server may still have them. */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [live, setLive] = useState<LiveCallState | null>(null);
  const callRef = useRef<LiveCall | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => watchRings(setRings), []);
  // A page change inside the workspace keeps this mounted; leaving the workspace ends the call.
  useEffect(() => () => callRef.current?.hangUp(), []);

  const busy = live !== null && live.phase !== 'over';
  const open = rings.filter(({ id }) => !done.has(id) && id !== live?.id);
  const first = open[0];

  useAlarm(busy ? undefined : first);

  useEffect(() => {
    if (live?.phase !== 'talking') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [live?.phase]);

  useEffect(() => {
    if (live?.phase !== 'over') return;
    // They ended it themselves: nothing to read.
    const timer = setTimeout(() => setLive(null), live.note ? NOTE_MS : 0);
    return () => clearTimeout(timer);
  }, [live?.phase, live?.note]);

  const hide = useCallback((id: string) => setDone((current) => new Set(current).add(id)), []);

  const newCall = useCallback((person: CallWith, onTalk?: () => void) => {
    const call = new LiveCall(person, (state) => {
      if (callRef.current !== call) return;
      setLive(state);
      if (state.phase === 'talking') onTalk?.();
    });
    callRef.current = call;
    return call;
  }, []);

  useEffect(
    () =>
      takeCallRequests(({ conversationId, ...person }) => {
        if (busy) return 'End your call first.';
        void newCall(person).start(conversationId);
        return null;
      }),
    [busy, newCall]
  );

  function answer(ring: RingingCall) {
    if (busy) return;
    // The next list may be from before it was answered.
    void newCall(ring, () => hide(ring.id)).answer(ring.id);
  }

  function decline(ring: RingingCall, all: boolean) {
    hide(ring.id);
    void callsApi.decline(ring.id, all).catch(() => undefined);
  }

  // One that could not be answered here (no microphone) rings on, so it is offered again.
  if (open.length === 0 && !live) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col items-end gap-3 sm:left-auto sm:w-80">
      {open.map((ring) => (
        <RingCard
          key={ring.id}
          ring={ring}
          busy={busy}
          onAnswer={() => answer(ring)}
          onDecline={() => decline(ring, false)}
          onReject={() => {
            if (window.confirm(`End the call of ${ring.name} for the whole team?`)) {
              decline(ring, true);
            }
          }}
        />
      ))}
      {live && (
        <LiveCallCard
          call={live}
          now={now}
          onMute={(muted) => callRef.current?.setMuted(muted)}
          onHangUp={() => callRef.current?.hangUp()}
          onClose={() => setLive(null)}
        />
      )}
    </div>
  );
}

/** Sound, the title of the tab, and a message of the computer where the person allowed those before. */
function useAlarm(ring: RingingCall | undefined) {
  const id = ring?.id;
  const name = ring?.name;
  useEffect(() => {
    if (!id || !name) return;
    const stop = new AbortController();
    void ringUntil(stop.signal);

    const title = document.title;
    const calling = `Call: ${name}`;
    document.title = calling;

    let message: Notification | undefined;
    if (
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      message = new Notification('WhatsApp call', { body: name, tag: id });
      message.onclick = () => window.focus();
    }
    return () => {
      stop.abort();
      message?.close();
      // Another page may have set its own title meanwhile.
      if (document.title === calling) document.title = title;
    };
  }, [id, name]);
}
