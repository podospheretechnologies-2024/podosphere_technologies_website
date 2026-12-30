'use client';

import { Mic, MicOff, Phone, PhoneOff, X } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import type { LiveCallState } from '../../lib/calls/call-client';
import { callLength } from '../../lib/calls/calls.client';
import type { RingingCall } from '../../types/whatsapp-calls';

const cardClass =
  'border-border bg-surface text-foreground pointer-events-auto w-full rounded-2xl border p-4 shadow-xl';

export function RingCard({
  ring,
  busy,
  onAnswer,
  onDecline,
  onReject,
}: {
  ring: RingingCall;
  /** They are in another call. */
  busy: boolean;
  onAnswer: () => void;
  onDecline: () => void;
  onReject: () => void;
}) {
  return (
    <section
      role="alertdialog"
      aria-label={`WhatsApp call from ${ring.name}`}
      className={cardClass}
    >
      <div className="flex items-center gap-3">
        <span className="bg-wa-accent text-wa-accent-foreground flex size-10 shrink-0 animate-pulse items-center justify-center rounded-full">
          <Phone className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{ring.name}</p>
          <p className="text-muted-foreground truncate text-xs">
            WhatsApp call{ring.clientName && ` · ${ring.clientName}`}
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="danger" onClick={onDecline}>
          <PhoneOff className="size-4" aria-hidden />
          Decline
        </Button>
        <button
          type="button"
          onClick={onAnswer}
          disabled={busy}
          className="bg-wa-accent text-wa-accent-foreground inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition hover:brightness-110 disabled:opacity-50"
        >
          <Phone className="size-4" aria-hidden />
          Answer
        </button>
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        {busy ? 'End your call first to answer. ' : 'Decline stops it on your screen only. '}
        <button type="button" onClick={onReject} className="hover:text-foreground underline">
          Turn the caller away
        </button>
      </p>
    </section>
  );
}

export function LiveCallCard({
  call,
  now,
  onMute,
  onHangUp,
  onClose,
}: {
  call: LiveCallState;
  now: number;
  onMute: (muted: boolean) => void;
  onHangUp: () => void;
  onClose: () => void;
}) {
  const over = call.phase === 'over';
  const line =
    call.phase === 'talking' && call.talkingSince !== null
      ? callLength(Math.max(0, Math.floor((now - call.talkingSince) / 1000)))
      : over
        ? 'Call ended'
        : call.phase === 'ringing'
          ? 'Ringing…'
          : 'Connecting…';
  return (
    <section aria-label={`Call with ${call.name}`} className={cardClass}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{call.name}</p>
          <p className="text-muted-foreground truncate text-xs tabular-nums">
            {line}
            {call.clientName && ` · ${call.clientName}`}
          </p>
        </div>
        {over ? (
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            <X className="size-4" aria-hidden />
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={() => onMute(!call.muted)}
              aria-pressed={call.muted}
              aria-label="Mute"
              title={call.muted ? 'They can’t hear you' : 'Mute'}
              disabled={call.phase !== 'talking'}
            >
              {call.muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            </Button>
            <Button variant="danger" onClick={onHangUp} aria-label="Hang up">
              <PhoneOff className="size-4" aria-hidden />
            </Button>
          </>
        )}
      </div>
      {call.muted && !over && (
        <p className="text-warning mt-2 text-xs">Muted: they can’t hear you.</p>
      )}
      {call.note && (
        <p role="alert" className="mt-2 text-xs">
          {call.note}
        </p>
      )}
    </section>
  );
}
