'use client';

import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { dropIndex, moveItem } from './bio-draft';

const iconButton =
  'text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-8 pointer-coarse:size-11 items-center justify-center rounded-md transition disabled:opacity-30';

/** Rows in an order that people change: with the buttons, or by dragging the handle. */
export function ReorderList<T extends { key: string }>({
  label,
  items,
  nameOf,
  onChange,
  canRemove = true,
  children,
}: {
  label: string;
  items: readonly T[];
  nameOf: (item: T) => string;
  onChange: (items: T[]) => void;
  canRemove?: boolean;
  children: (item: T) => ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const put = useCallback(
    (from: number, to: number) => {
      onChange(moveItem(items, from, to));
      setAnnouncement(`${nameOf(items[from])} is now ${to + 1} of ${items.length}`);
    },
    [items, nameOf, onChange]
  );

  function press(from: number, to: number) {
    put(from, to);
    // The row takes the focus along. At either end only one of its buttons still works.
    requestAnimationFrame(() => {
      const row = listRef.current?.children[to];
      const [up, down] = row?.querySelectorAll<HTMLButtonElement>('button[data-move]') ?? [];
      if (!up || !down) return;
      const [wanted, other] = to < from ? [up, down] : [down, up];
      (wanted.disabled ? other : wanted).focus();
    });
  }

  // On the window: a row that changes place in the page would lose a captured pointer.
  useEffect(() => {
    if (!dragged) return;
    function move(event: PointerEvent) {
      const from = items.findIndex(({ key }) => key === dragged);
      if (from < 0 || !listRef.current) return;
      const middles = [...listRef.current.children].map((row) => {
        const { top, height } = row.getBoundingClientRect();
        return top + height / 2;
      });
      const to = dropIndex(middles, event.clientY, from);
      if (to !== from) put(from, to);
    }
    const stop = () => setDragged(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [dragged, items, put]);

  return (
    <>
      <ul ref={listRef} aria-label={label} className="flex flex-col gap-2">
        {items.map((item, index) => {
          const name = nameOf(item);
          return (
            <li
              key={item.key}
              className={cn(
                'border-border bg-surface flex flex-wrap items-center gap-1 rounded-lg border py-2 pr-1.5 pl-1 sm:flex-nowrap',
                dragged === item.key && 'border-primary relative z-10 shadow-lg'
              )}
            >
              <span
                aria-hidden
                onPointerDown={(event) => {
                  if (event.currentTarget.closest('fieldset:disabled')) return;
                  event.preventDefault();
                  setDragged(item.key);
                }}
                className="text-muted-foreground flex h-10 w-7 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
              >
                <GripVertical className="size-4" />
              </span>
              <div className="min-w-0 flex-1 basis-0">{children(item)}</div>
              <div className="flex w-full shrink-0 justify-end sm:w-auto">
                <button
                  type="button"
                  aria-label={`Move ${name} up`}
                  disabled={index === 0}
                  data-move
                  onClick={() => press(index, index - 1)}
                  className={iconButton}
                >
                  <ArrowUp className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${name} down`}
                  disabled={index === items.length - 1}
                  data-move
                  onClick={() => press(index, index + 1)}
                  className={iconButton}
                >
                  <ArrowDown className="size-4" />
                </button>
                {canRemove && (
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() => onChange(items.filter(({ key }) => key !== item.key))}
                    className={cn(iconButton, 'hover:text-danger')}
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
