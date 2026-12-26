'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/shared/lib/cn';
import {
  insertMention,
  matchPeople,
  mentionAt,
  type MentionPerson,
} from '../../lib/team-chat.client';
import type { ComposerFieldProps } from '../client-chat/composer-form';

const MAX_SHOWN = 6;

interface MentionFieldProps extends ComposerFieldProps {
  people: MentionPerson[];
  onPick: (id: string) => void;
  /** Enter sends and Shift + Enter makes a new line. */
  enterSends?: boolean;
  className?: string;
}

/** A text box that offers people after "@". */
export function MentionField({
  id,
  value,
  maxLength,
  placeholder,
  sending,
  onChange,
  people,
  onPick,
  enterSends,
  className,
}: MentionFieldProps) {
  const listId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  /** Place of the "@" whose list was closed with Escape or by a choice. */
  const [closedAt, setClosedAt] = useState<number | null>(null);

  const mention = mentionAt(value, caret);
  const found =
    focused && mention && mention.start !== closedAt
      ? matchPeople(people, mention.query, MAX_SHOWN)
      : [];
  const open = found.length > 0;
  const activeIndex = Math.min(active, found.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  function moveCaret(next: number) {
    setCaret(next);
    if (!mentionAt(value, next)) setClosedAt(null);
  }

  function pick(person: MentionPerson) {
    if (!mention) return;
    const next = insertMention(value, mention.start, caret, person.name);
    if (next.text.length > maxLength) return;
    onChange(next.text);
    onPick(person.id);
    setCaret(next.caret);
    setClosedAt(mention.start);
    setActive(0);
    requestAnimationFrame(() => {
      fieldRef.current?.focus();
      fieldRef.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((activeIndex + step + found.length) % found.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(found[activeIndex]!);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setClosedAt(mention!.start);
        return;
      }
    }
    if (enterSends && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div className="relative">
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="People to mention"
          className="border-border bg-surface absolute bottom-full left-0 z-20 mb-1 max-h-60 w-64 max-w-full overflow-y-auto rounded-xl border p-1 shadow-xl"
        >
          {found.map((person, index) => (
            <li
              key={person.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              // Keeps the focus in the text box.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(person)}
              onMouseEnter={() => setActive(index)}
              className={cn(
                'cursor-pointer truncate rounded-lg px-3 py-2 text-sm',
                index === activeIndex && 'bg-surface-muted'
              )}
            >
              {person.name}
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={fieldRef}
        id={id}
        rows={2}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        readOnly={sending}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(activeIndex) : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setActive(0);
          const next = event.target.selectionStart;
          setCaret(next);
          if (!mentionAt(event.target.value, next)) setClosedAt(null);
        }}
        onSelect={(event) => moveCaret(event.currentTarget.selectionStart)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
        className={cn(
          'border-border bg-background block max-h-40 w-full resize-y rounded-lg border px-3 py-2 text-sm',
          className
        )}
      />
      <span role="status" className="sr-only">
        {open && `${found.length} found. Use the arrow keys and Enter to mention someone.`}
      </span>
    </div>
  );
}
