'use client';

import { Phone } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { requestCall } from '../../lib/calls/call-request';
import { callsApi } from '../../lib/calls/calls.client';
import { errorText } from '../../lib/inbox.client';

const TOLD_KEY = 'podo-calls-cost-told';
const COST =
  'Meta charges for calls that you start, by the minute. Calls that customers make are free. Call now?';

/** Once for each browser. True when they want to go on. */
function knowsTheCost(): boolean {
  try {
    if (localStorage.getItem(TOLD_KEY)) return true;
  } catch {
    // Without storage it is asked each time.
  }
  if (!window.confirm(COST)) return false;
  try {
    localStorage.setItem(TOLD_KEY, '1');
  } catch {
    // As above.
  }
  return true;
}

/** Calls the person of a chat, or asks them first whether that is all right. */
export function CallButton({
  conversationId,
  name,
  clientName,
  onAsked,
}: {
  conversationId: string;
  name: string;
  clientName: string | null;
  /** The question is in the chat now. */
  onAsked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function press() {
    setBusy(true);
    setNote(null);
    try {
      const { state, text } = await callsApi.permission(conversationId);
      if (state === 'allowed') {
        if (knowsTheCost()) setNote(requestCall({ conversationId, name, clientName }));
      } else if (state === 'no') {
        setNote(text);
      } else if (
        window.confirm(
          `${name} has not allowed calls yet. Send this question?\n\n“${text}”\n\nThey can say yes with one tap, for 7 days or for good.`
        )
      ) {
        await callsApi.askPermission(conversationId);
        setNote('Asked. You can call once they say yes.');
        onAsked();
      }
    } catch (error) {
      setNote(errorText(error, 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => void press()}
        aria-label={`Call ${name}`}
      >
        <Phone className="size-4" aria-hidden />
        {busy ? 'One moment…' : 'Call'}
      </Button>
      <p role="status" className="order-last basis-full text-xs empty:hidden">
        {note}
      </p>
    </>
  );
}
