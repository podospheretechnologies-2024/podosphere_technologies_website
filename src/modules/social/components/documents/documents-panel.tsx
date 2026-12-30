'use client';

import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { fetcher } from '@/shared/lib/fetcher';
import { DOCUMENTS_AT_ONCE } from '../../config/client-documents';
import { useFileDrop } from '../../hooks/use-file-drop';
import { documentsAddedText, documentsRoute } from '../../lib/client-documents.client';
import type { DocumentList } from '../../types/client-document';
import { DropOverlay } from '../upload/drop-overlay';
import { DocumentCard } from './document-card';
import { DocumentsTray } from './documents-tray';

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
      {rights.draft && (
        <AddDocuments clientId={clientId} clientName={clientName} onAdded={refresh} />
      )}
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

/** One button for one or many PDFs. Files dropped or pasted on this window work as well. */
function AddDocuments({
  clientId,
  clientName,
  onAdded,
}: {
  clientId: string;
  clientName: string;
  onAdded: () => Promise<void>;
}) {
  const area = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const dropping = useFileDrop({ area, enabled: !files, onFiles: open });

  function open(picked: File[]) {
    setMessage(null);
    setFiles(picked);
  }

  return (
    <div
      ref={area}
      className="border-border bg-surface-muted/40 flex flex-wrap items-center gap-3 rounded-xl border-2 border-dashed p-4"
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        aria-label="PDFs to add"
        accept="application/pdf,.pdf"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (picked.length > 0) open(picked);
        }}
      />
      <Button onClick={() => fileInput.current?.click()}>
        <FileUp aria-hidden className="size-4" />
        Add PDFs
      </Button>
      <p
        className="text-muted-foreground min-w-0 flex-1 basis-48 text-sm"
        role={message ? 'status' : undefined}
      >
        {message ??
          `Or drop them here. Up to ${DOCUMENTS_AT_ONCE} at once, 10 MB each. Every PDF becomes one document.`}
      </p>
      <DropOverlay shown={dropping} text="Drop PDFs here" />
      {files && (
        <DocumentsTray
          clientId={clientId}
          clientName={clientName}
          files={files}
          onAdded={(count) => setMessage(documentsAddedText(count))}
          onClose={() => {
            setFiles(null);
            // Also after giving up: some may have been added before one failed.
            void onAdded().catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}
