'use client';

import { createContext, useContext, useEffect, useId } from 'react';

type Report = (field: string, problem: string | null) => void;

/** How a field deep in the composer tells it that something typed there is not in the post yet. */
export const UnfinishedFields = createContext<Report>(() => {});

/** `problem` says what to do about this field before the post can be saved; null when it is fine. */
export function useUnfinishedField(problem: string | null): void {
  const field = useId();
  const report = useContext(UnfinishedFields);
  useEffect(() => {
    report(field, problem);
    return () => report(field, null);
  }, [report, field, problem]);
}
