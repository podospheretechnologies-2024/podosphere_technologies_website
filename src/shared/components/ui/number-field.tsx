'use client';

import { useState, type InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number;
  onChange: (value: number) => void;
};

/** The number a text stands for, or null while there is none (the field is empty). */
export function typedNumber(text: string): number | null {
  const value = Number(text);
  return text.trim() === '' || !Number.isFinite(value) ? null : value;
}

/**
 * Number input for a value that is never empty. Emptying it to type a new number leaves it empty
 * instead of putting a 0 in; leaving it empty brings the last number back.
 */
export function NumberField({ value, onChange, onBlur, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      {...props}
      type="number"
      value={draft ?? value}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = typedNumber(event.target.value);
        if (next !== null) onChange(next);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
