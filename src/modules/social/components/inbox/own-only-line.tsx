import { useOwnOnly } from '../../hooks/use-client-rights';

/** Tells a person that the list is only theirs, so that nobody looks for a chat that is not there. */
export function OwnOnlyLine({ what, className }: { what: string; className?: string }) {
  if (!useOwnOnly().limited) return null;
  return <p className={className ?? 'text-muted-foreground text-xs'}>You see your own {what}.</p>;
}
