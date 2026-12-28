import { ChevronRight, FileText } from 'lucide-react';
import Link from 'next/link';
import { DOCUMENT_KIND_LABELS } from '../../../config/client-documents';
import { PORTAL_DOCUMENTS_PATH } from '../../../lib/client-documents.client';
import { formatDayTime } from '../../../lib/portal-calendar';
import type { PortalDocument } from '../../../types/client-document';
import { PostStateMark } from '../calendar/post-state-mark';

/** Above the client's calendar: PDFs that wait for their yes, and the ones they answered. */
export function PortalDocuments({
  documents,
  timeZone,
}: {
  documents: PortalDocument[];
  timeZone: string;
}) {
  if (documents.length === 0) return null;
  const waiting = documents.filter((document) => document.state === 'needs_you');
  const answered = documents.filter((document) => document.state !== 'needs_you');
  return (
    <section aria-labelledby="documents-title" className="space-y-3">
      <h3 id="documents-title" className="text-lg font-semibold">
        {waiting.length > 0 ? `Documents to check (${waiting.length})` : 'Documents'}
      </h3>
      {waiting.length > 0 && <Rows documents={waiting} timeZone={timeZone} />}
      {answered.length > 0 && (
        <details>
          <summary className="min-h-8 cursor-pointer text-sm font-medium">
            Documents you answered ({answered.length})
          </summary>
          <div className="mt-2">
            <Rows documents={answered} timeZone={timeZone} />
          </div>
        </details>
      )}
    </section>
  );
}

function Rows({ documents, timeZone }: { documents: PortalDocument[]; timeZone: string }) {
  return (
    <ul className="divide-border border-border bg-surface divide-y rounded-xl border">
      {documents.map((document) => (
        <li key={document.id}>
          <Link
            href={`${PORTAL_DOCUMENTS_PATH}/${document.id}`}
            className="hover:bg-surface-muted focus-visible:outline-primary flex min-w-0 items-center gap-3 rounded-xl px-3 py-3 transition focus-visible:outline-2"
          >
            <FileText aria-hidden className="text-muted-foreground size-5 shrink-0" />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-sm font-medium break-words">{document.title}</span>
              <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                <span>{DOCUMENT_KIND_LABELS[document.kind]}</span>
                <span>Sent {formatDayTime(timeZone, document.version.sentAt)}</span>
                {document.asked && document.state === 'needs_you' && <span>New version</span>}
              </span>
            </span>
            <PostStateMark state={document.state} className="shrink-0 text-xs" />
            <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
