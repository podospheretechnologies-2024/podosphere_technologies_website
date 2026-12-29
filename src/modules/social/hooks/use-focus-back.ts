'use client';

import { useLayoutEffect } from 'react';

/**
 * Gives the focus back to where it was when this component came. For a dialog that is taken out of
 * the page instead of being closed: the browser does this only for one it closes itself.
 */
export function useFocusBack() {
  useLayoutEffect(() => {
    const before = document.activeElement;
    return () => {
      // A moment later: the button that opened it may be switched off until the page is drawn again.
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        if (before instanceof HTMLElement && before.isConnected) before.focus();
      });
    };
  }, []);
}
