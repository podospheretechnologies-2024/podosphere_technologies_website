import { useEffect } from 'react';

export const LEAVE_QUESTION = 'Leave without saving? Your changes will be lost.';

interface Warning {
  question: string;
  /** The form stays open, with its text, when another client is picked. */
  outlivesClient: boolean;
}

/** What would be lost now. Usually none or one. */
const unsaved = new Map<symbol, Warning>();

const ask = (warning: Warning | undefined) => !warning || window.confirm(warning.question);

/**
 * True when nothing would be lost, or the person says that it may be. Ask before a button leaves
 * the page or takes a form away; links are asked about by themselves.
 */
export function mayLeave(): boolean {
  return ask([...unsaved.values()][0]);
}

/** The same before another client is picked. */
export function maySwitchClient(): boolean {
  return ask([...unsaved.values()].find((warning) => !warning.outlivesClient));
}

const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();

function onClick(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.('a[href]');
  const opensElsewhere =
    event.ctrlKey || event.metaKey || event.shiftKey || link?.getAttribute('target') === '_blank';
  if (!link || opensElsewhere || mayLeave()) return;
  event.preventDefault();
  event.stopPropagation();
}

/** Holds a warning until the function it returns is called. Several of them ask once. */
export function warnOnLeave(warning: Warning): () => void {
  if (unsaved.size === 0) {
    window.addEventListener('beforeunload', onUnload);
    // Before the router of the app hears the click.
    document.addEventListener('click', onClick, true);
  }
  const id = Symbol();
  unsaved.set(id, warning);
  return () => {
    if (!unsaved.delete(id) || unsaved.size > 0) return;
    window.removeEventListener('beforeunload', onUnload);
    document.removeEventListener('click', onClick, true);
  };
}

/**
 * Asks before unsaved changes are lost: on reload, on closing the tab and on a link in the app.
 * Buttons that leave have to ask `mayLeave` themselves.
 */
export function useLeaveWarning(
  isUnsaved: boolean,
  { question = LEAVE_QUESTION, outlivesClient = false }: Partial<Warning> = {}
): void {
  useEffect(
    () => (isUnsaved ? warnOnLeave({ question, outlivesClient }) : undefined),
    [isUnsaved, question, outlivesClient]
  );
}
