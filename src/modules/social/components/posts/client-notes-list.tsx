import type { ClientNote } from '../../lib/client-notes';

/** Notes the client left on this post in the portal. */
export function ClientNotesList({ notes }: { notes: ClientNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul
      aria-label="Client notes"
      className="border-border bg-surface-muted/60 space-y-2 rounded-lg border p-3"
    >
      {notes.map((note, index) => (
        <li key={`${note.at}-${index}`} className="text-xs">
          <span className="font-medium">
            {note.kind ? 'Client asked for a change' : 'Client note'}
            {note.slide ? ` on slide ${note.slide}` : ''}
          </span>
          <span className="text-muted-foreground"> · {new Date(note.at).toLocaleString()}</span>
          <p className="mt-0.5 text-sm break-words whitespace-pre-wrap">{note.text}</p>
        </li>
      ))}
    </ul>
  );
}
