'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import type { ReelChoice, ReelStudyItem } from '../../../types/research';
import { Empty } from '../../growth/growth-ui';
import { TrendPicture } from '../../trends/trend-picture';
import { dayLabel, numbersLine } from './reel-ui';

const ALL = 'all';
const SHOWN_AT_FIRST = 6;

interface ReelChoicesProps {
  choices: readonly ReelChoice[];
  studies: readonly ReelStudyItem[];
  /** Key of the reel that is being loaded. */
  adding: string | null;
  disabled: boolean;
  /** Opening another reel would stop the file that goes up. */
  isUploading: boolean;
  onPick: (choice: ReelChoice) => void;
  onOpen: (id: string) => void;
}

/** Reels Instagram gives to the app: our own and those of accounts this client follows. */
export function ReelChoices({
  choices,
  studies,
  adding,
  disabled,
  isUploading,
  onPick,
  onOpen,
}: ReelChoicesProps) {
  const [handle, setHandle] = useState(ALL);
  const [showAll, setShowAll] = useState(false);
  const handles = [...new Set(choices.map((choice) => choice.handle))];
  const chosen = handles.includes(handle) ? handle : ALL;
  const matching = choices.filter((choice) => chosen === ALL || choice.handle === chosen);
  const shown = showAll ? matching : matching.slice(0, SHOWN_AT_FIRST);

  return (
    <div className="border-border space-y-3 border-t pt-4">
      <h3 className="text-sm font-medium">Or pick one of these</h3>
      {choices.length === 0 && (
        <Empty>
          Here you find the reels of this client’s Instagram and of accounts it follows, once they
          were read.
        </Empty>
      )}
      {handles.length > 1 && (
        <div className="[&_button]:min-h-10 sm:[&_button]:min-h-0">
          <SegmentedControl
            label="Account"
            options={[
              { value: ALL, label: 'All' },
              ...handles.map((value) => ({ value, label: value })),
            ]}
            value={chosen}
            onChange={setHandle}
          />
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((choice) => {
          const there = studies.find((study) => study.link === choice.link && study.videoUntil);
          const text = choice.text ?? 'Reel without a text';
          return (
            <li
              key={choice.key}
              className="border-border flex min-w-0 items-center gap-3 rounded-lg border p-2"
            >
              <TrendPicture url={choice.thumbnailUrl} className="h-20 w-12 shrink-0" />
              <div className="min-w-0 flex-1 text-xs">
                <p className="truncate text-sm font-medium">{choice.handle}</p>
                <p className="line-clamp-2 break-words">{text}</p>
                <p className="text-muted-foreground truncate">
                  {[dayLabel(choice.date), numbersLine(choice.numbers)].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Button
                variant="secondary"
                disabled={there ? isUploading : disabled}
                aria-label={`${there ? 'Open' : 'Add'}: ${choice.handle}, ${text.slice(0, 60)}`}
                onClick={() => (there ? onOpen(there.id) : onPick(choice))}
                className="shrink-0"
              >
                {there ? 'Open' : adding === choice.key ? 'Adding…' : 'Add'}
              </Button>
            </li>
          );
        })}
      </ul>
      {matching.length > shown.length && (
        <Button variant="ghost" onClick={() => setShowAll(true)}>
          Show all {matching.length}
        </Button>
      )}
    </div>
  );
}
