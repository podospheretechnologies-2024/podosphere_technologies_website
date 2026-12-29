'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { dragHasFiles, pastedFiles } from '../lib/file-drop';

interface FileDropOptions {
  /** The part of the page the files are for. It only listens while a person can see and use it. */
  area: RefObject<HTMLElement | null>;
  enabled?: boolean;
  /** `target` is what the files were dropped on, or what had the focus when they were pasted. */
  onFiles: (files: File[], target: Element | null) => void;
  /** Off for a page where it matters where the files are dropped. */
  paste?: boolean;
}

/** In view, and not under an open dialog. Two forms on one page never both get the files. */
function isInFront(area: HTMLElement | null): boolean {
  if (!area?.checkVisibility()) return false;
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  return !dialog || dialog.contains(area);
}

/** Files that are dropped anywhere on the page or pasted. True while some are dragged over it. */
export function useFileDrop({
  area,
  enabled = true,
  onFiles,
  paste = true,
}: FileDropOptions): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onFiles);

  useEffect(() => {
    latest.current = onFiles;
  });

  useEffect(() => {
    if (!enabled) return;
    /** Something of this page is dragged, e.g. a picture on it. */
    let own = false;
    const takes = (event: DragEvent) =>
      !own && dragHasFiles(event.dataTransfer) && isInFront(area.current);

    const listeners = {
      dragstart: () => {
        own = true;
      },
      dragend: () => {
        own = false;
      },
      // A dragged element that is gone by the end of its drag never tells that it ended.
      pointerdown: () => {
        own = false;
      },
      dragover: (event: DragEvent) => {
        if (!takes(event)) return;
        // Without this the browser would open the file instead.
        event.preventDefault();
        event.dataTransfer!.dropEffect = 'copy';
        setDragging(true);
      },
      dragleave: (event: DragEvent) => {
        // Nothing comes next: the pointer left the window, or the drag was given up.
        if (!event.relatedTarget) setDragging(false);
      },
      drop: (event: DragEvent) => {
        setDragging(false);
        const forUs = takes(event) && !event.defaultPrevented;
        own = false;
        if (!forUs) return;
        event.preventDefault();
        const files = Array.from(event.dataTransfer!.files);
        if (files.length > 0) latest.current(files, event.target as Element | null);
      },
    };
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !isInFront(area.current)) return;
      const files = pastedFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      latest.current(files, event.target as Element | null);
    };

    const all = Object.entries(listeners) as [keyof typeof listeners, (event: Event) => void][];
    for (const [name, listener] of all) window.addEventListener(name, listener);
    if (paste) window.addEventListener('paste', onPaste);
    return () => {
      for (const [name, listener] of all) window.removeEventListener(name, listener);
      window.removeEventListener('paste', onPaste);
      setDragging(false);
    };
  }, [area, enabled, paste]);

  return enabled && dragging;
}
