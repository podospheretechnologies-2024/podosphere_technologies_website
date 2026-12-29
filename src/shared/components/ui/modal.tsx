'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { cn } from '@/shared/lib/cn';
import { Button } from './button';

type ModalSize = 'md' | 'lg' | 'xl' | 'full';

const BOX = 'm-auto max-h-[90vh] w-full rounded-xl border';

const sizeClasses: Record<ModalSize, string> = {
  md: `${BOX} max-w-lg`,
  lg: `${BOX} max-w-3xl`,
  xl: `${BOX} max-w-7xl`,
  // The whole screen of a phone. The content fills the height and scrolls by itself.
  full: 'm-0 h-dvh max-h-none w-screen max-w-none sm:m-auto sm:h-[92vh] sm:w-[94vw] sm:max-w-5xl sm:rounded-xl sm:border',
};

interface ModalProps {
  open: boolean;
  title: string;
  description?: string;
  size?: ModalSize;
  /** "right" is a drawer over the full height; on a phone it fills the screen. */
  placement?: 'center' | 'right';
  onClose: () => void;
  /**
   * Asked before the dialog closes by itself: ✕, Escape or a click next to it. False keeps it
   * open. For forms where typed text would be lost.
   */
  mayClose?: () => boolean;
  children: ReactNode;
}

/** How the dialog closes by itself. Without `mayClose` it always does. */
export function closeHandlers({
  open,
  onClose,
  mayClose,
}: Pick<ModalProps, 'open' | 'onClose' | 'mayClose'>) {
  const close = () => {
    if (!mayClose || mayClose()) onClose();
  };
  return {
    close,
    onClick(event: SyntheticEvent<HTMLDialogElement>) {
      if (event.target === event.currentTarget) close();
    },
    onClose(event: SyntheticEvent<HTMLDialogElement>) {
      // React re-dispatches a nested dialog's close event to its parents.
      if (event.target !== event.currentTarget) return;
      // Already asked when `open` is off. Otherwise the browser closed it without asking.
      if (open && mayClose && !mayClose()) {
        event.currentTarget.showModal();
        return;
      }
      onClose();
    },
    // Browsers let a page stop only the first Escape with the cancel event, so the key is caught.
    onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
      if (!mayClose || event.key !== 'Escape' || event.defaultPrevented) return;
      if ((event.target as Element).closest('dialog') !== event.currentTarget) return;
      event.preventDefault();
      close();
    },
  };
}

// Native <dialog>: focus trapping, Escape to close and the backdrop come for free.
export function Modal({
  open,
  title,
  description,
  size = 'md',
  placement = 'center',
  onClose,
  mayClose,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const isFull = size === 'full';
  const handlers = closeHandlers({ open, onClose, mayClose });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={handlers.onClose}
      onClick={handlers.onClick}
      onKeyDown={handlers.onKeyDown}
      className={cn(
        'border-border bg-surface text-foreground p-0 backdrop:bg-black/50',
        sizeClasses[size],
        placement === 'right' && 'my-0 mr-0 ml-auto h-dvh max-h-dvh rounded-none'
      )}
    >
      <div
        className={
          isFull
            ? 'flex h-full flex-col p-3 sm:p-5'
            : placement === 'right'
              ? 'p-4 sm:p-6'
              : 'p-6'
        }
      >
        <div className={cn('flex items-start justify-between gap-4', isFull ? 'mb-3' : 'mb-5')}>
          <div className="min-w-0">
            <h2 className={cn('text-lg font-semibold', isFull && 'truncate')}>{title}</h2>
            {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
          </div>
          <Button
            variant="ghost"
            onClick={handlers.close}
            aria-label="Close"
            className="-mt-2 -mr-2 shrink-0"
          >
            ✕
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
