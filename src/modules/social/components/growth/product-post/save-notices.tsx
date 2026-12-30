import { Button } from '@/shared/components/ui/button';

const box = 'border-warning/40 bg-warning/10 flex flex-col gap-2 rounded-lg border p-3 text-sm';

/** The caption was changed by hand or by AI, and what it tells about changed after that. */
export function CaptionNotice({
  outdated,
  onNew,
  onKeep,
}: {
  /** Prices, percentages and codes in the caption that are no longer true. */
  outdated: readonly string[];
  onNew: () => void;
  onKeep: () => void;
}) {
  return (
    <div role="alert" className={box}>
      <p>
        <span className="font-medium">Your caption is from before the last change.</span>{' '}
        {outdated.length > 0
          ? `It still says ${outdated.join(', ')}. Choose one before you save.`
          : 'Check that it still fits.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onNew}>
          Use the new caption
        </Button>
        <Button size="sm" variant="secondary" onClick={onKeep}>
          Keep mine
        </Button>
      </div>
    </div>
  );
}

/** Picked products that are sold out, until a person says that they may go in all the same. */
export function SoldOutNotice({
  names,
  onUse,
  onTakeOut,
}: {
  names: readonly string[];
  onUse: () => void;
  onTakeOut: () => void;
}) {
  return (
    <div role="alert" className={box}>
      <p>
        <span className="font-medium">Sold out in the store:</span> {names.join(', ')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onUse}>
          Use anyway
        </Button>
        <Button size="sm" variant="secondary" onClick={onTakeOut}>
          Take out
        </Button>
      </div>
    </div>
  );
}
