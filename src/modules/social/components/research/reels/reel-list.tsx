'use client';

import { ChevronRight, Film } from 'lucide-react';
import type { Tone } from '../../../lib/ai-team.client';
import type { ReelStudyItem } from '../../../types/research';
import { Empty, Panel, Pill } from '../../growth/growth-ui';
import { dayLabel, secondsLabel } from './reel-ui';

function stateOf({ job }: ReelStudyItem): { label: string; tone: Tone } {
  switch (job?.state) {
    case 'QUEUED':
      return { label: 'Waits for its turn', tone: 'info' };
    case 'RUNNING':
      return { label: 'Being watched', tone: 'info' };
    case 'READY':
    case 'ACCEPTED':
      return { label: 'Taken apart', tone: 'good' };
    case 'FAILED':
      return { label: 'Did not work', tone: 'bad' };
    default:
      return { label: 'Not taken apart yet', tone: 'muted' };
  }
}

export function ReelList({
  studies,
  disabled = false,
  onOpen,
}: {
  studies: readonly ReelStudyItem[];
  disabled?: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    <Panel title={`Your reels (${studies.length})`}>
      {studies.length === 0 && (
        <Empty>None yet. Add a reel that did well, and see shot by shot how it is made.</Empty>
      )}
      {studies.length > 0 && (
        <ul className="divide-border border-border divide-y overflow-hidden rounded-lg border">
          {studies.map((study) => {
            const { label, tone } = stateOf(study);
            const about = [
              study.handle,
              secondsLabel(study.seconds),
              `added ${dayLabel(study.createdAt)}`,
            ];
            return (
              <li key={study.id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onOpen(study.id)}
                  className="enabled:hover:bg-surface-muted focus-visible:outline-primary flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Film aria-hidden className="text-muted-foreground size-5 shrink-0" />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">{study.title}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {about.filter(Boolean).join(' · ')}
                    </span>
                    <span className="mt-1 block sm:hidden">
                      <Pill tone={tone}>{label}</Pill>
                    </span>
                  </span>
                  <span className="hidden sm:block">
                    <Pill tone={tone}>{label}</Pill>
                  </span>
                  <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
