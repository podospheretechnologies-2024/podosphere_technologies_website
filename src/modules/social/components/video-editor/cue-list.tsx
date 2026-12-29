'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import {
  cueText,
  setCueText,
  setCueTimes,
  type SubtitleCue,
} from '../../lib/video-editor/subtitles';

const fieldClass =
  'border-border bg-surface h-8 rounded-md border px-2 text-sm outline-none focus:border-primary';

/** Every subtitle with its text and times. */
export function CueList({
  cues,
  activeId,
  seconds,
  onChange,
  onSeek,
  onAdd,
  disabled,
}: {
  cues: SubtitleCue[];
  activeId: string | undefined;
  seconds: number;
  onChange: (cues: SubtitleCue[]) => void;
  onSeek: (time: number) => void;
  onAdd: () => void;
  disabled: boolean;
}) {
  const replace = (cue: SubtitleCue) =>
    onChange(
      cues.map((entry) => (entry.id === cue.id ? cue : entry)).sort((a, b) => a.start - b.start)
    );

  return (
    <div className="space-y-2">
      <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {cues.map((cue, index) => (
          <li
            key={cue.id}
            className={cn(
              'flex flex-wrap items-center gap-1.5 rounded-lg p-1.5',
              cue.id === activeId && 'bg-surface-muted'
            )}
          >
            <TextField
              cue={cue}
              label={`Text of subtitle ${index + 1}`}
              onFocus={() => onSeek((cue.start + cue.end) / 2)}
              onCommit={(text) => replace(setCueText(cue, text))}
              disabled={disabled}
            />
            <TimeField
              label={`Start of subtitle ${index + 1} in seconds`}
              value={cue.start}
              max={seconds}
              onCommit={(start) => replace(setCueTimes(cue, start, Math.max(start, cue.end)))}
              disabled={disabled}
            />
            <TimeField
              label={`End of subtitle ${index + 1} in seconds`}
              value={cue.end}
              max={seconds}
              onCommit={(end) => replace(setCueTimes(cue, Math.min(cue.start, end), end))}
              disabled={disabled}
            />
            <button
              type="button"
              onClick={() => onChange(cues.filter((entry) => entry.id !== cue.id))}
              disabled={disabled}
              aria-label={`Delete subtitle ${index + 1}`}
              className="text-danger hover:bg-danger/10 flex size-8 items-center justify-center rounded-md"
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" onClick={onAdd} disabled={disabled}>
        <Plus className="size-4" />
        Add a subtitle here
      </Button>
    </div>
  );
}

/** Keeps what is typed until the field is left, so a space or an empty field does not jump. */
function TextField({
  cue,
  label,
  onFocus,
  onCommit,
  disabled,
}: {
  cue: SubtitleCue;
  label: string;
  onFocus: () => void;
  onCommit: (text: string) => void;
  disabled: boolean;
}) {
  const text = cueText(cue);
  return (
    <input
      key={text}
      defaultValue={text}
      onFocus={onFocus}
      onBlur={(event) => {
        const typed = event.target.value.trim();
        if (!typed) event.target.value = text;
        else if (typed !== text) onCommit(typed);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      aria-label={label}
      disabled={disabled}
      className={cn(fieldClass, 'min-w-40 flex-1')}
    />
  );
}

function TimeField({
  label,
  value,
  max,
  onCommit,
  disabled,
}: {
  label: string;
  value: number;
  max: number;
  onCommit: (value: number) => void;
  disabled: boolean;
}) {
  const shown = value.toFixed(1);
  return (
    <input
      key={shown}
      type="number"
      min={0}
      max={max}
      step={0.1}
      defaultValue={shown}
      onBlur={(event) => {
        const typed = Number.parseFloat(event.target.value);
        if (!Number.isFinite(typed)) event.target.value = shown;
        else if (event.target.value !== shown) onCommit(Math.min(max, Math.max(0, typed)));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      aria-label={label}
      disabled={disabled}
      className={cn(fieldClass, 'w-16 tabular-nums')}
    />
  );
}
