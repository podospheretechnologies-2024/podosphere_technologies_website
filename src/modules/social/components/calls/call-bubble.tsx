'use client';

import { Phone, PhoneMissed } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { callLine, callsApi, recordingUrl } from '../../lib/calls/calls.client';
import { errorText } from '../../lib/inbox.client';
import type { CallFileState, WhatsAppCallItem } from '../../types/whatsapp-calls';
import { useWorkspaceRole } from '../shell/workspace-role-context';

function missing(what: string, state: CallFileState | null): string | null {
  if (state === 'pending') return `The ${what} comes in a few minutes.`;
  if (state === 'failed') return `The ${what} could not be fetched from Meta.`;
  if (state === 'deleted') return `The ${what} was removed.`;
  return null;
}

/** A call between the messages of a chat, with what was kept of it. */
export function CallBubble({ call, onDeleted }: { call: WhatsAppCallItem; onDeleted: () => void }) {
  const { canManageCampaigns: isAdmin } = useWorkspaceRole();
  const [error, setError] = useState<string | null>(null);
  const bad = call.status === 'missed' || call.status === 'failed';
  const Icon = bad ? PhoneMissed : Phone;
  // Nobody talked: Meta keeps nothing of it.
  const talked = call.status === 'ended';
  const notes = talked
    ? [missing('recording', call.recording), missing('transcript', call.transcript)].filter(Boolean)
    : [];
  const kept = call.recording === 'stored' || call.transcript === 'stored';

  async function remove() {
    if (
      !window.confirm(
        'Remove the recording, the transcript and the summary of this call? This can’t be undone. Meta deletes its own copy within 7 days.'
      )
    ) {
      return;
    }
    setError(null);
    try {
      await callsApi.deleteFiles(call.id);
      onDeleted();
    } catch (err) {
      setError(errorText(err, 'Could not remove it. Try again.'));
    }
  }

  return (
    <div
      className={cn('mt-2 flex', call.direction === 'outbound' ? 'justify-end' : 'justify-start')}
    >
      <div className="bg-wa-bubble-in text-foreground w-fit max-w-[85%] space-y-2 rounded-xl px-3 py-2 text-sm shadow-[0_1px_0.5px_rgb(0_0_0/0.13)] sm:max-w-[75%]">
        <div className="flex items-center gap-2.5">
          <Icon
            className={cn('size-4 shrink-0', bad ? 'text-danger' : 'text-wa-accent')}
            aria-hidden
          />
          <span>
            <span className="block font-medium">{callLine(call)}</span>
            <span className="text-muted-foreground block text-[11px] tabular-nums">
              {new Date(call.startedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
              {call.person && ` · ${call.person}`}
            </span>
          </span>
        </div>
        {call.recording === 'stored' && (
          <audio
            controls
            preload="none"
            src={recordingUrl(call.id)}
            className="w-64 max-w-full"
            aria-label="Recording of the call"
          />
        )}
        {call.summary && (
          <div className="space-y-1">
            <p className="text-muted-foreground text-[11px]">Summary by AI. Check what matters.</p>
            <p className="whitespace-pre-wrap">{call.summary.summary}</p>
            {call.summary.nextSteps.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4">
                {call.summary.nextSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {call.transcript === 'stored' && <Transcript id={call.id} />}
        {notes.map((note) => (
          <p key={note} className="text-muted-foreground text-xs">
            {note}
          </p>
        ))}
        {isAdmin && (kept || call.summary) && (
          <button
            type="button"
            onClick={() => void remove()}
            className="text-muted-foreground hover:text-danger text-xs underline"
          >
            Remove what was kept
          </button>
        )}
        {error && (
          <p role="alert" className="text-danger text-xs">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function Transcript({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read only when someone opens it: a long call is a long text.
  async function load(open: boolean) {
    if (!open || text !== null) return;
    setError(null);
    try {
      setText((await callsApi.transcript(id)).text || 'Nothing was understood.');
    } catch (err) {
      setError(errorText(err, 'Could not open it. Try again.'));
    }
  }

  return (
    <details onToggle={(event) => void load(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs font-medium">What was said</summary>
      <div className="mt-1 max-h-64 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap">
        {error ?? text ?? 'Loading…'}
      </div>
    </details>
  );
}
