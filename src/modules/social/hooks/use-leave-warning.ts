import { useEffect } from 'react';

export const LEAVE_QUESTION = 'Leave without saving? Your changes will be lost.';

/** Asks before unsaved changes are lost: on reload, on closing the tab and on a link in the app. */
export function useLeaveWarning(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return;
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    function onClick(event: MouseEvent) {
      const link = (event.target as Element | null)?.closest?.('a[href]');
      const opensElsewhere =
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        link?.getAttribute('target') === '_blank';
      if (!link || opensElsewhere || window.confirm(LEAVE_QUESTION)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener('beforeunload', onUnload);
    // Before the router of the app hears the click.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved]);
}
