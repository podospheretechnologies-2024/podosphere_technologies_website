import { Button } from '@/shared/components/ui/button';

/** In place of a list or numbers that did not load, so the client can try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="border-border bg-surface rounded-xl border p-10 text-center text-sm"
    >
      <p className="text-danger">{message}</p>
      <Button type="button" variant="secondary" onClick={onRetry} className="mt-3">
        Try again
      </Button>
    </div>
  );
}
