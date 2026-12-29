import { sourceLink } from '../../../lib/research-report';
import type { ReportSource } from '../../../types/research';

/** What a line is based on: links where there is a page, else words. */
export function SourceList({ sources }: { sources: readonly ReportSource[] }) {
  if (sources.length === 0) return null;
  return (
    <p className="text-muted-foreground text-xs">
      Based on:{' '}
      {sources.map((source, index) => {
        const { label, href } = sourceLink(source);
        return (
          <span key={index}>
            {index > 0 && ' · '}
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary py-1 break-words underline"
              >
                {label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <span className="break-words">{label}</span>
            )}
          </span>
        );
      })}
    </p>
  );
}
