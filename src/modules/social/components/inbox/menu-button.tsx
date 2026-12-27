'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

/** A button that opens a short list of actions. Escape, a click outside or a choice closes it. */
export function MenuButton({
  label,
  icon,
  text,
  align = 'right',
  side = 'bottom',
  children,
}: {
  label: string;
  icon: ReactNode;
  /** Shown next to the icon; without it the button is icon only. */
  text?: string;
  align?: 'left' | 'right';
  side?: 'top' | 'bottom';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'text-muted-foreground hover:bg-surface-muted hover:text-foreground flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition',
          open && 'bg-surface-muted text-foreground'
        )}
      >
        {icon}
        {text}
      </button>
      {open && (
        <div
          role="group"
          aria-label={label}
          onClick={close}
          className={cn(
            'border-border bg-surface absolute z-20 max-h-64 w-60 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-xl border p-1 shadow-xl',
            align === 'right' ? 'right-0' : 'left-0',
            side === 'bottom' ? 'top-full mt-1' : 'bottom-full mb-1'
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  onClick,
  disabled,
  danger,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'hover:bg-surface-muted block w-full truncate rounded-lg px-3 py-2 text-left text-sm disabled:opacity-50',
        danger ? 'text-danger' : 'text-foreground'
      )}
    >
      {children}
    </button>
  );
}
