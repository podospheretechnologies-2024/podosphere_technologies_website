'use client';

import { FileUp } from 'lucide-react';
import { useEffect, useRef } from 'react';

/**
 * Covers the page while files are dragged over it. A popover, so that it is also on top of an open
 * dialog. The pointer goes through it, so the files still land on what is below.
 */
export function DropOverlay({
  shown,
  text = 'Drop files here',
}: {
  shown: boolean;
  text?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlay = ref.current;
    if (!overlay?.showPopover) return;
    if (shown && !overlay.matches(':popover-open')) overlay.showPopover();
    if (!shown && overlay.matches(':popover-open')) overlay.hidePopover();
  }, [shown]);

  return (
    <div
      ref={ref}
      popover="manual"
      aria-hidden
      className="pointer-events-none fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-black/40 p-3 sm:p-6"
    >
      <div className="border-primary flex h-full items-center justify-center rounded-2xl border-4 border-dashed">
        <p className="bg-surface text-foreground flex items-center gap-3 rounded-xl px-6 py-4 text-lg font-semibold shadow-xl">
          <FileUp className="text-primary size-6" />
          {text}
        </p>
      </div>
    </div>
  );
}
