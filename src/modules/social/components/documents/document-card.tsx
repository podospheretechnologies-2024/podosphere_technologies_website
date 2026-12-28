'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TITLE_MAX_LENGTH,
} from '../../config/client-documents';
import {
  addDocumentVersion,
  deleteDocument,
  documentFileProblem,
  documentFileUrl,
  sendDocument,
  updateDocument,
} from '../../lib/client-documents.client';
import { formatFileSize } from '../../lib/media.client';
import { formatPostDate } from '../../lib/posts.client';
import type {
  ClientDocumentKind,
  ClientDocumentStatus,
  DocumentItem,
  DocumentList,
  DocumentVersionItem,
} from '../../types/client-document';

const STATUS_STYLES: Record<ClientDocumentStatus, string> = {
  DRAFT: 'bg-surface-muted text-muted-foreground',
  WITH_CLIENT: 'bg-primary/10 text-primary',
  APPROVED: 'bg-success/10 text-success',
  CHANGE_ASKED: 'bg-warning/10 text-warning',
};

interface DocumentCardProps {
  clientId: string;
  clientName: string;
  document: DocumentItem;
  rights: DocumentList['rights'];
  onChanged: () => Promise<void>;
}

/** One document for the team: where it stands, what the client wrote, every version. */
export function DocumentCard({
  clientId,
  clientName,
  document,
  rights,
  onChanged,
}: DocumentCardProps) {
  const { id, title, kind, status, versions } = document;
  const fileInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'send' | 'edit' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newest = versions[0]!;
  const sent = versions.find((version) => version.sentAt);
  const waits = !newest.sentAt;
  // What the client has in front of them changes only by who may send to the client.
  const mayChange = rights.draft && (!sent || rights.approve);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setMode(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work. Please try again.');
    }
    // After a refusal as well: somebody else may have changed it.
    await onChanged().catch(() => undefined);
    setBusy(false);
  }

  function addVersion(file: File | undefined) {
    if (fileInput.current) fileInput.current.value = '';
    if (!file) return;
    const problem = documentFileProblem(file);
    if (problem) setError(problem);
    else void run(() => addDocumentVersion(clientId, id, file));
  }

  function remove() {
    const text = sent
      ? `Delete "${title}"? ${clientName} will no longer see it either.`
      : `Delete "${title}"?`;
    if (window.confirm(text)) void run(() => deleteDocument(clientId, id));
  }

  return (
    <article
      aria-label={title}
      className="border-border bg-surface space-y-3 rounded-xl border p-4"
    >
      {mode === 'edit' ? (
        <EditForm
          document={document}
          busy={busy}
          onSave={(body) => void run(() => updateDocument(clientId, id, body))}
          onCancel={() => setMode(null)}
        />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold break-words">{title}</h3>
            <p className="text-muted-foreground text-xs">{DOCUMENT_KIND_LABELS[kind]}</p>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-md px-2 py-0.5 text-xs font-medium',
              STATUS_STYLES[status]
            )}
          >
            {DOCUMENT_STATUS_LABELS[status]}
          </span>
        </div>
      )}

      {sent && waits && (
        <p className="text-sm">
          Version {newest.number} is not sent yet. The client still has version {sent.number}.
        </p>
      )}

      <ol className="divide-border divide-y text-sm">
        {versions.map((version) => (
          <li key={version.id} className="py-2">
            <VersionRow
              version={version}
              href={documentFileUrl(clientId, id, version.id)}
              replaced={Boolean(sent && version.id !== sent.id)}
            />
          </li>
        ))}
      </ol>

      {mode === 'send' ? (
        <div className="bg-surface-muted space-y-2 rounded-lg px-3 py-3 text-sm">
          <p>
            Send version {newest.number} to {clientName}? They see it in their portal, and their
            portal logins get an email.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void run(() => sendDocument(clientId, id, newest.id))}
            >
              {busy ? 'Sending…' : 'Yes, send it'}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        mode === null && (
          <div className="flex flex-wrap gap-2">
            {waits && rights.approve && (
              <Button size="sm" disabled={busy} onClick={() => setMode('send')}>
                Send to client
              </Button>
            )}
            {rights.draft && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/pdf,.pdf"
                  aria-label={`New version of ${title}`}
                  className="hidden"
                  onChange={(event) => addVersion(event.target.files?.[0])}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                >
                  {busy ? 'Working…' : 'New version'}
                </Button>
              </>
            )}
            {mayChange && (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('edit')}>
                  Edit
                </Button>
                <Button size="sm" variant="danger-ghost" disabled={busy} onClick={remove}>
                  Delete
                </Button>
              </>
            )}
            {waits && !rights.approve && (
              <p className="text-muted-foreground self-center text-xs">
                Ask someone with the “Approve” right to send it to the client.
              </p>
            )}
          </div>
        )
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </article>
  );
}

function answerText({ sentAt, decision, decidedAt, decidedBy }: DocumentVersionItem): string {
  if (!sentAt) return 'Not sent';
  if (!decision || !decidedAt) return `Sent ${formatPostDate(sentAt)}`;
  const by = decidedBy ? ` by ${decidedBy}` : '';
  return `${decision === 'APPROVED' ? 'Approved' : 'Change asked'}${by}, ${formatPostDate(decidedAt)}`;
}

function VersionRow({
  version,
  href,
  replaced,
}: {
  version: DocumentVersionItem;
  href: string;
  /** Not the one the client has now. */
  replaced: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium break-all underline underline-offset-2"
        >
          Version {version.number}: {version.fileName}
        </a>
        <span className="text-muted-foreground text-xs">{formatFileSize(version.size)}</span>
      </p>
      <p className="text-muted-foreground text-xs">
        {answerText(version)}
        {replaced && version.sentAt && !version.decision ? '. Replaced by a newer version' : ''}
      </p>
      {version.note && (
        <p className="bg-surface-muted rounded-lg px-3 py-2 break-words whitespace-pre-wrap">
          <span className="font-medium">The client wrote: </span>
          {version.note}
        </p>
      )}
    </div>
  );
}

function EditForm({
  document,
  busy,
  onSave,
  onCancel,
}: {
  document: DocumentItem;
  busy: boolean;
  onSave: (body: { title: string; kind: ClientDocumentKind }) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(document.title);
  const [kind, setKind] = useState(document.kind);
  function save(event: FormEvent) {
    event.preventDefault();
    onSave({ title: title.trim(), kind });
  }
  return (
    <form onSubmit={save} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
      <Input
        aria-label="Title"
        autoFocus
        value={title}
        maxLength={DOCUMENT_TITLE_MAX_LENGTH}
        required
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
      />
      <select
        aria-label="Kind"
        value={kind}
        disabled={busy}
        onChange={(event) => setKind(event.target.value as ClientDocumentKind)}
        className={inputClass}
      >
        {DOCUMENT_KINDS.map((value) => (
          <option key={value} value={value}>
            {DOCUMENT_KIND_LABELS[value]}
          </option>
        ))}
      </select>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={busy}>
          Save
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
