'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';

const NEAR_BOTTOM_PX = 80;

interface ChatLogProps {
  loaded: boolean;
  /** Why the newest messages could not be loaded. */
  error: unknown;
  empty: boolean;
  emptyText: string;
  hasMore: boolean;
  loadOlder: () => Promise<void>;
  /** The list follows when this changes. */
  newestId: string | undefined;
  /** Leaves a person who scrolled up where they are, unless the newest entry is their own. */
  keepPlace?: { newestIsOwn: boolean };
  className?: string;
  /** For the lines below the list. */
  statusClassName?: string;
  children: ReactNode;
}

/** The scrolling part of a chat: loading, older pages and following new messages. */
export function ChatLog({
  loaded,
  error,
  empty,
  emptyText,
  hasMore,
  loadOlder,
  newestId,
  keepPlace,
  className,
  statusClassName,
  children,
}: ChatLogProps) {
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const follow = useRef(true);

  useEffect(() => {
    follow.current = !keepPlace || keepPlace.newestIsOwn;
  }, [keepPlace]);

  // Follow new messages; older pages keep the place of the reader.
  useEffect(() => {
    const list = listRef.current;
    if (list && newestId && (follow.current || atBottom.current))
      list.scrollTop = list.scrollHeight;
  }, [newestId]);

  async function older() {
    setLoadingOlder(true);
    setOlderError(null);
    const list = listRef.current;
    const fromBottom = list ? list.scrollHeight - list.scrollTop : 0;
    try {
      await loadOlder();
      requestAnimationFrame(() => {
        if (list) list.scrollTop = list.scrollHeight - fromBottom;
      });
    } catch (err) {
      setOlderError(err instanceof Error ? err.message : 'Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <>
      <div
        ref={listRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          atBottom.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;
        }}
        className={cn('overflow-y-auto', className)}
      >
        {!loaded ? (
          <p className="text-muted-foreground text-sm">
            {error
              ? error instanceof Error
                ? error.message
                : 'Could not load the chat.'
              : 'Loading messages…'}
          </p>
        ) : empty ? (
          <p className="text-muted-foreground text-sm">{emptyText}</p>
        ) : (
          <>
            {hasMore && (
              <button
                type="button"
                disabled={loadingOlder}
                onClick={() => void older()}
                className="text-primary w-full rounded-lg py-2 text-sm font-medium disabled:opacity-60"
              >
                {loadingOlder ? 'Loading…' : 'Load older messages'}
              </button>
            )}
            {children}
          </>
        )}
      </div>
      {loaded && Boolean(error) && (
        <p role="status" className={cn('text-muted-foreground text-xs', statusClassName)}>
          New messages could not be loaded. Trying again.
        </p>
      )}
      {olderError && (
        <p role="alert" className={cn('text-danger text-sm', statusClassName)}>
          {olderError}
        </p>
      )}
    </>
  );
}
