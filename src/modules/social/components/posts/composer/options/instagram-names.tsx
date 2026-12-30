'use client';

import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { readInstagramUsername } from '../../../../config/channel-options';
import { unfinishedNameProblem, usernameProblem } from '../../../../lib/tag-pins';
import { useUnfinishedField } from '../unfinished-fields';

/** Instagram names, one after another. They are only checked for how they are written. */
export function NameList({
  title,
  label,
  names,
  max,
  onChange,
  canAdd,
  disabled,
}: {
  /** What the names are for, for a message far away from this field. */
  title: string;
  label: string;
  names: readonly string[];
  max: number;
  onChange: (names: string[]) => void;
  /** Off when the files of the post do not allow it; names that are there can still go. */
  canAdd: boolean;
  disabled: boolean;
}) {
  const problemId = useId();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const hasField = canAdd && names.length < max;
  useUnfinishedField(hasField ? unfinishedNameProblem(title, typed, names) : null);

  function add() {
    const wrong = usernameProblem(typed, names);
    setProblem(wrong);
    if (wrong) return;
    onChange([...names, readInstagramUsername(typed)]);
    setTyped('');
  }

  return (
    <div className="space-y-2">
      {names.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {names.map((name) => (
            <li
              key={name}
              className="bg-surface-muted flex max-w-full items-center rounded-full pl-3 text-sm"
            >
              <span className="min-w-0 truncate">@{name}</span>
              <button
                type="button"
                onClick={() => onChange(names.filter((other) => other !== name))}
                disabled={disabled}
                aria-label={`Remove @${name}`}
                className="text-muted-foreground hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasField && (
        <div className="flex gap-2">
          <Input
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(null);
            }}
            // A name that was typed and not added would be missing from the post without a word.
            onBlur={() => {
              if (typed.trim()) add();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              add();
            }}
            placeholder="@name on Instagram"
            aria-label={label}
            aria-invalid={problem !== null}
            aria-describedby={problem ? problemId : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
          />
          <Button
            variant="secondary"
            onClick={add}
            disabled={disabled || !typed.trim()}
            aria-label={`Add ${typed.trim() || 'a name'}`}
          >
            Add
          </Button>
        </div>
      )}
      {hasField && problem && (
        <p id={problemId} role="alert" className="text-danger text-xs">
          {problem}
        </p>
      )}
    </div>
  );
}
