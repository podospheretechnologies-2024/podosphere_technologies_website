'use client';

import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { ApiError } from '@/shared/lib/fetcher';
import { DOCUMENT_KIND_LABELS, DOCUMENT_NOTE_MAX_LENGTH } from '../../../config/client-documents';
import { answerDocument, portalDocumentFileUrl } from '../../../lib/client-documents.client';
import { formatFileSize } from '../../../lib/media.client';
import { formatDayTime } from '../../../lib/portal-calendar';
import type { PortalDocument } from '../../../types/client-document';
import { PostStateMark } from '../calendar/post-state-mark';

/** Phones show one page of a PDF in a frame, or download it: they get a button instead. */
const WIDE_SCREEN = '(min-width: 768px) and (pointer: fine)';

function canShowInline(): boolean {
  return window.matchMedia(WIDE_SCREEN).matches && navigator.pdfViewerEnabled !== false;
}

function onScreenChange(notify: () => void) {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

interface PortalDocumentViewProps {
  document: PortalDocument;
  timeZone: string;
  canAct: boolean;
}

/** One document for the client: the PDF, what they asked before, and their answer. */
export function PortalDocumentView({
  document: initial,
  timeZone,
  canAct,
}: PortalDocumentViewProps) {
  const [document, setDocument] = useState(initial);
  const [answered, setAnswered] = useState<string | null>(null);
  const answerRef = useRef<HTMLParagraphElement>(null);
  const inline = useSyncExternalStore(onScreenChange, canShowInline, () => false);
  const url = portalDocumentFileUrl(document);
  const { title, kind, state, version, asked, note, decidedAt } = document;

  useEffect(() => {
    if (answered) answerRef.current?.focus();
  }, [answered]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h2 className="text-2xl font-bold break-words">{title}</h2>
        <p className="text-muted-foreground text-sm">
          {DOCUMENT_KIND_LABELS[kind]} · Sent {formatDayTime(timeZone, version.sentAt)}
        </p>
        <PostStateMark state={state} className="text-sm" />
      </div>

      {asked && (
        <div className="bg-surface-muted rounded-lg px-4 py-3 text-sm">
          <p className="font-medium">New version. You asked:</p>
          <p className="mt-1 break-words whitespace-pre-wrap">{asked.text}</p>
          <p className="text-muted-foreground mt-1 text-xs">{formatDayTime(timeZone, asked.at)}</p>
        </div>
      )}

      <div className="space-y-3">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="border-border bg-surface hover:bg-surface-muted inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition max-md:w-full max-md:justify-center"
        >
          <ExternalLink aria-hidden className="size-4" />
          Open PDF ({formatFileSize(version.size)})
        </a>
        {inline && (
          <iframe
            key={version.id}
            src={url}
            title={title}
            className="border-border bg-surface-muted h-[75vh] w-full rounded-xl border"
          />
        )}
      </div>

      {answered && (
        <p
          ref={answerRef}
          tabIndex={-1}
          role="status"
          className="bg-surface-muted rounded-lg px-4 py-3 text-sm font-medium outline-none"
        >
          {answered}
        </p>
      )}
      {!answered && state === 'approved' && decidedAt && (
        <p className="text-sm">Approved on {formatDayTime(timeZone, decidedAt)}.</p>
      )}
      {state === 'changes_asked' && note && (
        <div className="bg-surface-muted rounded-lg px-4 py-3 text-sm">
          <p className="font-medium">You asked for a change</p>
          <p className="mt-1 break-words whitespace-pre-wrap">{note}</p>
          {decidedAt && (
            <p className="text-muted-foreground mt-1 text-xs">
              {formatDayTime(timeZone, decidedAt)}
            </p>
          )}
        </div>
      )}
      {state === 'needs_you' &&
        (canAct ? (
          <DocumentAnswer
            document={document}
            onAnswered={(next) => {
              setDocument(next);
              setAnswered(
                next.state === 'approved'
                  ? 'Approved. We told the team.'
                  : 'We told the team. You will see the new version here when they send it.'
              );
            }}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            You can read this document here. Ask the team if you want to approve documents yourself.
          </p>
        ))}
    </div>
  );
}

function DocumentAnswer({
  document,
  onAnswered,
}: {
  document: PortalDocument;
  onAnswered: (document: PortalDocument) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; stale: boolean } | null>(null);

  async function answer(note?: string) {
    setBusy(true);
    setError(null);
    try {
      onAnswered(await answerDocument(document, note));
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0;
      setError({
        text: caught instanceof ApiError ? caught.message : 'That did not work. Please try again.',
        // Another version, or already answered: what is on screen is old.
        stale: [404, 409, 412].includes(status),
      });
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const note = text.trim();
    if (note.length < 2) {
      setError({ text: 'Write what should change.', stale: false });
      return;
    }
    void answer(note);
  }

  return (
    <div className="max-w-xl space-y-3">
      {writing ? (
        <form onSubmit={send} className="space-y-3">
          <label className="block text-sm font-medium">
            What should change?
            <textarea
              autoFocus
              rows={4}
              value={text}
              maxLength={DOCUMENT_NOTE_MAX_LENGTH}
              required
              disabled={busy}
              placeholder="For example: page 3, use the new price"
              onChange={(event) => setText(event.target.value)}
              className="border-border bg-surface focus-visible:outline-primary mt-1.5 w-full rounded-lg border px-3 py-2 text-sm font-normal focus-visible:outline-2"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send to the team'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setWriting(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={busy} onClick={() => void answer()}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
          <Button
            variant="secondary"
            className="max-md:px-2"
            disabled={busy}
            onClick={() => setWriting(true)}
          >
            Ask for a change
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error.text}{' '}
          {error.stale && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="underline underline-offset-2"
            >
              Load it again
            </button>
          )}
        </p>
      )}
    </div>
  );
}
