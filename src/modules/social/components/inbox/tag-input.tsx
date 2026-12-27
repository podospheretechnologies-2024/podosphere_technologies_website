'use client';

import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { addTags } from '../../lib/inbox.client';

/** Short words as removable chips. Enter or a comma adds what is typed. */
export function TagInput({
  label,
  hint,
  values,
  onChange,
  max,
  maxLength,
  placeholder,
  suggestions = [],
  addOnBlur = false,
  disabled = false,
}: {
  label: string;
  hint?: string;
  values: string[];
  onChange: (values: string[]) => void;
  max: number;
  maxLength: number;
  placeholder?: string;
  suggestions?: string[];
  /** In a form: a word typed without Enter still counts when the person moves on to Save. */
  addOnBlur?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const full = values.length >= max;

  function add(raw: string) {
    setText('');
    const next = addTags(values, raw, { max, maxLength });
    if (next.length !== values.length) onChange(next);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span className="text-muted-foreground text-xs tabular-nums">
          {values.length} / {max}
        </span>
      </div>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {values.map((value) => (
            <li
              key={value}
              className="bg-surface-muted flex max-w-full items-center gap-1 rounded-md py-0.5 pr-1 pl-2 text-xs"
            >
              <span className="truncate">{value}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove ${value}`}
                  onClick={() => onChange(values.filter((item) => item !== value))}
                  className="text-muted-foreground hover:text-foreground rounded p-1"
                >
                  <X className="size-3" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        value={text}
        list={suggestions.length > 0 ? `${id}-list` : undefined}
        autoComplete="off"
        disabled={disabled}
        readOnly={full}
        placeholder={full ? `Up to ${max}` : placeholder}
        onChange={(event) => {
          const { value } = event.target;
          if (value.includes(',')) add(value);
          else setText(value.slice(0, maxLength));
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          add(text);
        }}
        onBlur={() => {
          if (addOnBlur) add(text);
        }}
        className="border-border bg-surface placeholder:text-muted-foreground focus:border-primary h-9 w-full rounded-lg border px-3 text-sm disabled:opacity-60"
      />
      {suggestions.length > 0 && (
        <datalist id={`${id}-list`}>
          {suggestions
            .filter((item) => !values.includes(item))
            .map((item) => (
              <option key={item} value={item} />
            ))}
        </datalist>
      )}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}
