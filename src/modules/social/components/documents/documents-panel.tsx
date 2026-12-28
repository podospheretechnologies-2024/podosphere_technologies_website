'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { fetcher } from '@/shared/lib/fetcher';
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  DOCUMENT_TITLE_MAX_LENGTH,
} from '../../config/client-documents';
import {
  createDocument,
  documentFileProblem,
  documentsRoute,
} from '../../lib/client-documents.client';
import type { ClientDocumentKind, DocumentList } from '../../types/client-document';
import { DocumentCard } from './document-card';

const PORTAL_HINT = {
  off: 'The Calendar is switched off in this client’s portal, so they cannot see documents. Switch it on in their portal settings before you send one.',
  view: 'This client can read documents, but not approve them: their portal Calendar is set to “View only”.',
  act: null,
} as const;

export function DocumentsPanel({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { data, error, mutate } = useSWR<DocumentList>(documentsRoute(clientId), fetcher);

  if (!data) {
    return (
      <p role={error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
        {error
          ? error instanceof Error
            ? error.message
            : 'Could not load the documents.'
          : 'Loading…'}
      </p>
    );
  }

  const { documents, rights, portalLevel } = data;
  const hint = PORTAL_HINT[portalLevel];
  const refresh = () => mutate().then(() => undefined);

  return (
    <div className="space-y-5">
      {hint && (
        <p className="border-warning/50 bg-warning/5 rounded-lg border px-3 py-2 text-sm">{hint}</p>
      )}
      {rights.draft && <NewDocumentForm clientId={clientId} onAdded={refresh} />}
      {documents.length === 0 ? (
        <p className="border-border text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">
          No documents yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {documents.map((document) => (
            <li key={document.id}>
              <DocumentCard
                clientId={clientId}
                clientName={clientName}
                document={document}
                rights={rights}
                onChanged={refresh}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewDocumentForm({
  clientId,
  onAdded,
}: {
  clientId: string;
  onAdded: () => Promise<void>;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<ClientDocumentKind>('CONTENT_PLAN');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function pick(picked: File | null) {
    const problem = picked && documentFileProblem(picked);
    if (problem && fileInput.current) fileInput.current.value = '';
    setFile(problem ? null : picked);
    setMessage(problem ? { ok: false, text: problem } : null);
    if (picked && !problem && !title.trim()) {
      setTitle(picked.name.replace(/\.pdf$/i, '').slice(0, DOCUMENT_TITLE_MAX_LENGTH));
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setMessage({ ok: false, text: 'Choose a PDF first.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await createDocument(clientId, { file, title: title.trim(), kind });
      setFile(null);
      setTitle('');
      if (fileInput.current) fileInput.current.value = '';
      setMessage({ ok: true, text: 'Added. The client does not see it until it is sent.' });
      await onAdded();
    } catch (error) {
      setMessage({
        ok: false,
        text: error instanceof Error ? error.message : 'Could not add the document.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={add}
      aria-label="Add a document"
      className="border-border bg-surface-muted/40 grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
    >
      <div className="space-y-1 sm:col-span-2">
        <label htmlFor={`${id}-file`} className="block text-sm font-medium">
          PDF, up to 10 MB
        </label>
        <input
          ref={fileInput}
          id={`${id}-file`}
          type="file"
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={(event) => pick(event.target.files?.[0] ?? null)}
          className="file:border-border file:bg-surface w-full text-sm file:mr-3 file:h-10 file:rounded-lg file:border file:px-3 file:text-sm file:font-medium"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-title`} className="block text-sm font-medium">
          Title
        </label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={DOCUMENT_TITLE_MAX_LENGTH}
          required
          disabled={busy}
          placeholder="January content plan"
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-kind`} className="block text-sm font-medium">
          Kind
        </label>
        <select
          id={`${id}-kind`}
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
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Uploading…' : 'Add document'}
        </Button>
        {message && (
          <p
            role={message.ok ? 'status' : 'alert'}
            className={message.ok ? 'text-sm' : 'text-danger text-sm'}
          >
            {message.text}
          </p>
        )}
      </div>
    </form>
  );
}
