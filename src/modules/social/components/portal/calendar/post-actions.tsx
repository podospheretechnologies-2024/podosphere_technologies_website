'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import type { ClientNote } from '../../../lib/client-notes';
import {
  approvedText,
  approvePost,
  askForChange,
  decisionError,
  leaveNote,
} from '../../../lib/portal-content.client';
import type { PortalPostItem, PortalPostState } from '../../../types/portal-content';

const NOTE_MAX_LENGTH = 2000;

export interface Decision {
  state: Extract<PortalPostState, 'approved' | 'changes_asked'>;
  text: string;
}

interface PostActionsProps {
  item: PortalPostItem & { group: string };
  now: string;
  timeZone: string;
  onNotes: (notes: ClientNote[]) => void;
  onDecided: (decision: Decision) => void;
  /** Something changed on the server. */
  onChanged: () => void;
}

export function PostActions({
  item,
  now,
  timeZone,
  onNotes,
  onDecided,
  onChanged,
}: PostActionsProps) {
  const [writing, setWriting] = useState<'change' | 'note' | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noted, setNoted] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNoted(false);
    try {
      await action();
    } catch (caught) {
      setError(decisionError(caught));
    } finally {
      setBusy(false);
      // After a refusal as well: the post was probably decided somewhere else.
      onChanged();
    }
  }

  const approve = () =>
    run(async () => {
      const result = await approvePost(item.group);
      onDecided({ state: 'approved', text: approvedText(item, result, { now, timeZone }) });
    });

  function send(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (value.length < 2) {
      setError(writing === 'change' ? 'Write what should change.' : 'Write a short note first.');
      return;
    }
    void run(async () => {
      if (writing === 'change') {
        await askForChange(item.group, value);
        onDecided({
          state: 'changes_asked',
          text: 'We told the team. The post will not go out until you approve the new version.',
        });
        return;
      }
      const { notes } = await leaveNote(item.group, value);
      onNotes(notes);
      setNoted(true);
      setWriting(null);
      setText('');
    });
  }

  return (
    <div className="space-y-3">
      {writing ? (
        <form onSubmit={send} className="space-y-3">
          <label className="block text-sm font-medium">
            {writing === 'change' ? 'What should change?' : 'Your note'}
            <textarea
              autoFocus
              rows={4}
              value={text}
              maxLength={NOTE_MAX_LENGTH}
              required
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
              className="border-border bg-surface focus-visible:outline-primary mt-1.5 w-full rounded-lg border px-3 py-2 text-sm font-normal focus-visible:outline-2"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Sending…' : writing === 'change' ? 'Send to the team' : 'Save note'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setWriting(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button className="sm:col-span-2" disabled={busy} onClick={() => void approve()}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setWriting('change')}>
            Ask for a change
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setWriting('note')}>
            Leave a note
          </Button>
        </div>
      )}
      <p role="status" className="text-sm empty:hidden">
        {noted ? 'Note saved. The post still needs your approval.' : ''}
      </p>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
