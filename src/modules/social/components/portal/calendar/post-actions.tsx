'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import type { ClientNote } from '../../../lib/client-notes';
import {
  approvedText,
  approvePost,
  askForChange,
  decisionError,
  isChanged,
  isGone,
  leaveNote,
  slideCount,
} from '../../../lib/portal-content.client';
import type { PortalPostItem, PortalPostState } from '../../../types/portal-content';

const NOTE_MAX_LENGTH = 2000;

/** What stands in the place of the buttons, once there is nothing left to answer. */
export interface Decision {
  /** Missing when the agency took the post back: it is in none of the client's states. */
  state?: Extract<PortalPostState, 'approved' | 'changes_asked'>;
  text: string;
  /** What the client wrote, when it could not be sent any more. */
  unsent?: string;
}

interface PostActionsProps {
  item: PortalPostItem & { group: string };
  now: string;
  timeZone: string;
  /** Shown from the start: why the client is asked again. */
  notice?: string;
  onNotes: (notes: ClientNote[]) => void;
  onDecided: (decision: Decision) => void;
  /** Something changed on the server. */
  onChanged: () => void;
  /** The agency changed the post after it was opened here: show the new version. */
  onStale: (notice: string) => void;
}

export function PostActions({
  item,
  now,
  timeZone,
  notice,
  onNotes,
  onDecided,
  onChanged,
  onStale,
}: PostActionsProps) {
  const [writing, setWriting] = useState<'change' | 'note' | null>(null);
  const [text, setText] = useState('');
  /** 0 = the whole post. */
  const [slide, setSlide] = useState(0);
  const slides = slideCount(item);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(notice ?? null);
  const [noted, setNoted] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNoted(false);
    let stale = false;
    try {
      await action();
    } catch (caught) {
      const message = decisionError(caught);
      if (isGone(caught)) onDecided({ text: message, unsent: writing ? text.trim() : '' });
      else setError(message);
      stale = isChanged(caught);
      if (stale) onStale(message);
    } finally {
      setBusy(false);
      // After a refusal as well: the post was probably decided somewhere else. `onStale` loads the
      // page itself, and a second load at the same time would make it read the old one.
      if (!stale) onChanged();
    }
  }

  const approve = () =>
    run(async () => {
      const result = await approvePost(item);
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
        await askForChange(item.group, value, slide || undefined);
        onDecided({
          state: 'changes_asked',
          text: 'We told the team. The post is on hold while they work on your change.',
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
    // On phones the buttons stay in view under a long preview, except while writing.
    <div
      className={cn(
        'space-y-3',
        !writing &&
          'max-md:border-border max-md:bg-surface max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-6 max-md:-mb-6 max-md:border-t max-md:px-6 max-md:pt-3 max-md:pb-4'
      )}
    >
      {writing ? (
        <form onSubmit={send} className="space-y-3">
          {writing === 'change' && slides > 0 && (
            <label className="block text-sm font-medium">
              What is it about?
              <select
                value={slide}
                disabled={busy}
                onChange={(event) => setSlide(Number(event.target.value))}
                className="border-border bg-surface focus-visible:outline-primary mt-1.5 h-11 w-full rounded-lg border px-3 text-sm font-normal focus-visible:outline-2"
              >
                <option value={0}>The whole post</option>
                {Array.from({ length: slides }, (_, index) => (
                  <option key={index} value={index + 1}>
                    Slide {index + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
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
        <div className="grid grid-cols-2 gap-2">
          <Button className="col-span-2" disabled={busy} onClick={() => void approve()}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
          <Button
            variant="secondary"
            className="max-md:px-2"
            disabled={busy}
            onClick={() => setWriting('change')}
          >
            Ask for a change
          </Button>
          <Button
            variant="secondary"
            className="max-md:px-2"
            disabled={busy}
            onClick={() => setWriting('note')}
          >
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
