import { cn } from '@/shared/lib/cn';

export interface ToggleOption {
  id: string;
  label: string;
  /** Small text behind the label. */
  note?: string | null;
}

/** Several of a few things, each a button that is on or off. */
export function ToggleList({
  label,
  hint,
  options,
  selected,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  options: readonly ToggleOption[];
  selected: readonly string[];
  disabled?: boolean;
  onChange: (selected: string[]) => void;
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {options.map(({ id, label: name, note }) => {
            const on = selected.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                disabled={disabled}
                onClick={() =>
                  onChange(on ? selected.filter((item) => item !== id) : [...selected, id])
                }
                className={cn(
                  'max-w-full truncate rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-60',
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground'
                )}
              >
                {name}
                {note && <span className="opacity-70"> ({note})</span>}
              </button>
            );
          })}
        </div>
      )}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}
