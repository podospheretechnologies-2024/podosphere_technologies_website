import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { MEDIA_FORMAT_NAMES } from '../../config/media';
import { noteWithSlide } from '../../lib/client-notes';
import { hasChanges } from '../../lib/post-changes';
import type { BeforeNow, ChangedMedia, PostChanges } from '../../types/post-changes';

interface PostChangesPanelProps {
  changes: PostChanges;
  /** Who reads it: the client themselves, or their team. */
  viewer: 'client' | 'team';
  formatDate: (iso: string) => string;
}

const MARKS = { new: 'New', moved: 'Moved', gone: 'Taken out' } as const;

/** What is different from the version the client had before. */
export function PostChangesPanel({ changes, viewer, formatDate }: PostChangesPanelProps) {
  const { asked, date, channels, added, removed } = changes;
  const several = channels.length > 1;
  return (
    <section
      aria-label="What changed"
      className="border-border @container min-w-0 space-y-3 rounded-xl border p-4 text-sm"
    >
      <div className="space-y-1">
        <p className="font-semibold">New version</p>
        {asked && (
          <p className="break-words whitespace-pre-wrap">
            <span className="text-muted-foreground">
              {viewer === 'client' ? 'You asked: ' : 'The client asked: '}
            </span>
            {noteWithSlide(asked.text, asked.slide)}
          </p>
        )}
      </div>

      {date && <Difference title="Time" value={date} show={(value) => formatDate(value)} />}
      {channels.map((change) => {
        const on = several ? ` on ${change.channels}` : '';
        return (
          <div key={change.channels} className="space-y-3">
            {change.format && (
              <Difference
                title={`Goes out as${on}`}
                value={change.format}
                show={(format) => MEDIA_FORMAT_NAMES[format]}
              />
            )}
            {change.media && (
              <Difference
                title={`Pictures and videos${on}`}
                value={change.media}
                show={(media, side) => (
                  // The client's slide number is about the version they had.
                  <Files media={media} asked={side === 'before' ? asked?.slide : undefined} />
                )}
              />
            )}
            {change.text && (
              <Difference
                title={`Text${on}`}
                value={change.text}
                show={(text) => text.trim() || <None>No text</None>}
              />
            )}
            {change.details && (
              <Difference
                title={`Details${on}`}
                value={change.details}
                show={(lines) =>
                  lines.map(({ label, value }) => `${label}: ${value}`).join('\n') || (
                    <None>None</None>
                  )
                }
              />
            )}
            {change.comments && (
              <Difference
                title={`Comments${on}`}
                value={change.comments}
                show={(lines) => lines.join('\n\n') || <None>No comment</None>}
              />
            )}
          </div>
        );
      })}
      {added.length > 0 && <p>Now also on {added.join(', ')}.</p>}
      {removed.length > 0 && <p>No longer on {removed.join(', ')}.</p>}
      {!hasChanges(changes) && (
        <p className="text-muted-foreground">
          The text, files and time are the same as in the version before.
        </p>
      )}
    </section>
  );
}

function None({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground italic">{children}</span>;
}

function Difference<T>({
  title,
  value,
  show,
}: {
  title: string;
  value: BeforeNow<T>;
  show: (value: T, side: 'before' | 'now') => ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-muted-foreground text-xs font-medium">{title}</p>
      <dl className="grid gap-2 @md:grid-cols-2">
        {(['before', 'now'] as const).map((side) => (
          <div
            key={side}
            className={cn(
              'min-w-0 rounded-lg px-3 py-2',
              side === 'now' ? 'bg-primary/10' : 'bg-surface-muted'
            )}
          >
            <dt className="text-xs font-semibold">{side === 'now' ? 'Now' : 'Before'}</dt>
            <dd className="mt-1 max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
              {show(value[side], side)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Files({ media, asked }: { media: ChangedMedia[]; asked?: number }) {
  if (media.length === 0) return <None>No files</None>;
  return (
    <ol className="flex flex-wrap gap-2">
      {media.map((file, index) => {
        const name = media.length > 1 ? `Slide ${index + 1}` : file.type;
        return (
          <li key={`${file.url}-${index}`} className="w-16">
            <a
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${name}${file.mark ? `, ${MARKS[file.mark].toLowerCase()}` : ''}`}
              className={cn(
                'bg-surface block size-16 overflow-hidden rounded-md border-2',
                file.mark ? 'border-primary' : 'border-transparent',
                file.mark === 'gone' && 'border-dashed opacity-70'
              )}
            >
              {file.type === 'video' ? (
                <video src={file.url} muted preload="metadata" className="size-full object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={file.url} alt="" loading="lazy" className="size-full object-cover" />
              )}
            </a>
            <span aria-hidden className="mt-0.5 block text-[11px] leading-tight">
              {media.length > 1 ? index + 1 : ''}
              {file.mark ? ` ${MARKS[file.mark]}` : ''}
              {asked === index + 1 && media.length > 1 ? ' (asked)' : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
