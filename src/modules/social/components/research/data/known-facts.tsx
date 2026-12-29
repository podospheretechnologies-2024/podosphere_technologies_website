import { Check, Minus } from 'lucide-react';
import Link from 'next/link';
import type { KnownFact } from '../../../types/research';

export function KnownFacts({ known }: { known: readonly KnownFact[] }) {
  return (
    <ul className="divide-border divide-y">
      {known.map(({ key, label, line, isThere, href }) => (
        <li key={key} className="flex items-center gap-3 py-1 first:pt-0 last:pb-0">
          {isThere ? (
            <Check aria-hidden className="text-success size-4 shrink-0" />
          ) : (
            <Minus aria-hidden className="text-muted-foreground size-4 shrink-0" />
          )}
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">{label}</p>
            <p className="text-muted-foreground break-words">{line}</p>
          </div>
          <Link
            href={href}
            className="text-primary focus-visible:outline-primary flex min-h-10 shrink-0 items-center rounded-md px-2 text-sm font-medium hover:underline focus-visible:outline-2"
          >
            {isThere ? 'Open' : 'Fill in'}
            <span className="sr-only">: {label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
