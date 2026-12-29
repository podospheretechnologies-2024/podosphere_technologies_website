import { Button } from '@/shared/components/ui/button';

/** What somebody else saved while a person was typing. The typed words stay in the form. */
export function SavedNow({
  parts,
  onTake,
}: {
  parts: readonly (readonly [label: string, text: string])[];
  onTake: () => void;
}) {
  return (
    <div className="border-border bg-surface-muted space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">What is saved now</p>
      <div
        tabIndex={0}
        role="region"
        aria-label="What is saved now"
        className="focus-visible:outline-primary max-h-60 space-y-2 overflow-y-auto rounded-md focus-visible:outline-2"
      >
        {parts.map(([label, text]) => (
          <div key={label}>
            <p className="text-muted-foreground text-xs">{label}</p>
            <p className="break-words whitespace-pre-line">{text || 'Empty'}</p>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Your own words are still in the form. Save again to put them in the place of this.
      </p>
      <Button variant="secondary" onClick={onTake}>
        Use what is saved
      </Button>
    </div>
  );
}
