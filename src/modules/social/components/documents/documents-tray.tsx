'use client';

import { useId, useState } from 'react';
import { Input, inputClass } from '@/shared/components/ui/input';
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  DOCUMENT_TITLE_MAX_LENGTH,
  DOCUMENTS_AT_ONCE,
} from '../../config/client-documents';
import {
  createDocument,
  documentFileProblem,
  titleFromFile,
} from '../../lib/client-documents.client';
import type { ClientDocumentKind, DocumentItem } from '../../types/client-document';
import { UploadTray } from '../upload/upload-tray';

interface DocumentsTrayProps {
  clientId: string;
  clientName: string;
  files: File[];
  /** How many documents were added; the client does not see them before they are sent. */
  onAdded: (count: number) => void;
  onClose: () => void;
}

/** Several PDFs at once, one document each. Nothing is saved before the button is pressed. */
export function DocumentsTray({
  clientId,
  clientName,
  files,
  onAdded,
  onClose,
}: DocumentsTrayProps) {
  const id = useId();
  const [kind, setKind] = useState<ClientDocumentKind>('CONTENT_PLAN');
  /** Titles that were typed. The others come from the file name. */
  const [titles, setTitles] = useState<Record<string, string>>({});
  const titleOf = (entry: { id: string; file: File }) =>
    titles[entry.id] ?? titleFromFile(entry.file.name);

  return (
    <UploadTray<DocumentItem>
      title={`Add documents for ${clientName}`}
      initialFiles={files}
      accept="application/pdf,.pdf"
      startOn="send"
      max={DOCUMENTS_AT_ONCE}
      problem={documentFileProblem}
      upload={async (file, options, entryId) => {
        const title = titleOf({ id: entryId, file }).trim();
        const { document } = await createDocument(clientId, { file, title, kind }, options);
        return document;
      }}
      sendLabel={(count) => (count > 1 ? `Add ${count} documents` : 'Add document')}
      notReady={(entries) =>
        entries.some((entry) => !titleOf(entry).trim()) ? 'Every document needs a title.' : null
      }
      details={(entry, locked) => (
        <div className="space-y-1">
          <label htmlFor={`${id}-title`} className="block text-sm font-medium">
            Title
          </label>
          <Input
            id={`${id}-title`}
            value={titleOf(entry)}
            maxLength={DOCUMENT_TITLE_MAX_LENGTH}
            disabled={locked}
            onChange={(event) =>
              setTitles((current) => ({ ...current, [entry.id]: event.target.value }))
            }
          />
        </div>
      )}
      options={(locked) => (
        <div className="space-y-1">
          <label htmlFor={`${id}-kind`} className="block text-sm font-medium">
            Kind, for all of them
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            disabled={locked}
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
      )}
      onSend={(added) => onAdded(added.length)}
      onClose={onClose}
    />
  );
}
