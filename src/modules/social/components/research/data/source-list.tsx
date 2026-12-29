'use client';

import { FileText, Link2, PenLine } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useAction } from '../../../hooks/use-ai-team';
import { lengthText } from '../../../lib/research-data';
import { readSourceAgain, removeSource } from '../../../lib/research-data.client';
import { trendDateLabel } from '../../../lib/trends.client';
import type { ResearchSourceItem } from '../../../types/research';
import { ConfirmDialog, PageLinks, Problem } from '../../ai-team/team-ui';
import { Empty } from '../../growth/growth-ui';
import { SourceDialog } from './source-dialog';

const KINDS = {
  NOTE: { label: 'Note', icon: PenLine },
  LINK: { label: 'Link', icon: Link2 },
  FILE: { label: 'File', icon: FileText },
} as const;

const SHOWN_AT_FIRST = 8;

interface SourceListProps {
  clientId: string;
  sources: readonly ResearchSourceItem[];
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

export function SourceList({ clientId, sources, canDraft, onChanged }: SourceListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ResearchSourceItem | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (sources.length === 0) {
    return <Empty>Nothing yet. A short note about what the client wants is a good start.</Empty>;
  }
  const shown = showAll ? sources : sources.slice(0, SHOWN_AT_FIRST);
  return (
    <>
      <ul className="divide-border divide-y">
        {shown.map((source) => (
          <SourceRow
            key={source.id}
            clientId={clientId}
            source={source}
            canDraft={canDraft}
            onOpen={() => setOpenId(source.id)}
            onRemove={() => setRemoving(source)}
            onChanged={onChanged}
          />
        ))}
      </ul>
      {sources.length > shown.length && (
        <Button variant="ghost" className="self-start" onClick={() => setShowAll(true)}>
          Show all {sources.length}
        </Button>
      )}
      {openId && (
        <SourceDialog
          key={openId}
          clientId={clientId}
          id={openId}
          canDraft={canDraft}
          onChanged={onChanged}
          onClose={() => setOpenId(null)}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove "${removing.title}"?`}
          confirmLabel="Remove"
          busyLabel="Removing…"
          onConfirm={async () => {
            await removeSource(clientId, removing.id);
            await onChanged();
          }}
          onClose={() => setRemoving(null)}
        >
          <p>
            The next report is made without it. A report that is there already stays as it is. This
            cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

function SourceRow({
  clientId,
  source,
  canDraft,
  onOpen,
  onRemove,
  onChanged,
}: {
  clientId: string;
  source: ResearchSourceItem;
  canDraft: boolean;
  onOpen: () => void;
  onRemove: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { busy, error, run } = useAction<'read'>();
  const { label, icon: Icon } = KINDS[source.kind];
  return (
    <li className="min-w-0 space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <h3 className="min-w-0 font-medium break-words">{source.title}</h3>
      </div>
      {source.url && (
        <div className="min-w-0 text-xs">
          <PageLinks sources={[source.url]} />
        </div>
      )}
      <p className="text-muted-foreground line-clamp-2 break-words">{source.start}</p>
      <p className="text-muted-foreground text-xs">
        {label} · {lengthText(source.characters)} · {source.kind === 'NOTE' ? 'added' : 'read'}{' '}
        {trendDateLabel(source.createdAt)}
      </p>
      {source.note && <p className="text-warning text-xs break-words">{source.note}</p>}
      <div className="-ml-4 flex flex-wrap">
        <Button variant="ghost" aria-label={`Open ${source.title}`} onClick={onOpen}>
          {canDraft && source.kind === 'NOTE' ? 'Open and change' : 'Open'}
        </Button>
        {canDraft && source.kind === 'LINK' && (
          <Button
            variant="ghost"
            aria-label={`Read ${source.title} again`}
            disabled={busy !== null}
            onClick={() =>
              void run('read', async () => {
                await readSourceAgain(clientId, source.id);
                await onChanged();
              })
            }
          >
            {busy ? 'Reading…' : 'Read again'}
          </Button>
        )}
        {canDraft && (
          <Button
            variant="danger-ghost"
            aria-label={`Remove ${source.title}`}
            disabled={busy !== null}
            onClick={onRemove}
          >
            Remove
          </Button>
        )}
      </div>
      {error && <Problem>{error} What was read before is still there.</Problem>}
    </li>
  );
}
