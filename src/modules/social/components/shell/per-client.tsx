'use client';

import { Fragment, type ReactNode } from 'react';
import { useClientScopeKey } from '../../hooks/use-client-scope';

/**
 * Starts its children fresh when another client is picked, so a form or list filled for one client
 * is never shown, saved or sent for the next one.
 */
export function PerClient({ children }: { children: ReactNode }) {
  return <Fragment key={useClientScopeKey()}>{children}</Fragment>;
}
