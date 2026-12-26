import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground block text-xs">{hint}</span>}
    </label>
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'border-border bg-surface text-foreground focus:border-primary h-10 w-full min-w-0 rounded-lg border px-3 text-sm disabled:opacity-60',
        className
      )}
      {...props}
    />
  );
}

/** A text area that says how much room is left. */
export function CountedTextarea({
  value,
  maxLength,
  className,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'maxLength'> & {
  value: string;
  maxLength: number;
}) {
  return (
    <span className="block">
      <textarea
        value={value}
        maxLength={maxLength}
        className={cn(
          'border-border bg-surface text-foreground placeholder:text-muted-foreground focus:border-primary min-h-20 w-full rounded-lg border px-3 py-2 text-sm disabled:opacity-60',
          className
        )}
        {...props}
      />
      <span
        aria-hidden
        className={cn(
          'block text-right text-xs tabular-nums',
          value.length >= maxLength ? 'text-warning' : 'text-muted-foreground'
        )}
      >
        {value.length} / {maxLength}
      </span>
    </span>
  );
}

export function Chip({
  tone = 'plain',
  title,
  children,
}: {
  tone?: 'plain' | 'danger' | 'warning';
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex max-w-36 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
        tone === 'plain' && 'border-border bg-surface-muted text-muted-foreground',
        tone === 'danger' && 'border-danger/40 bg-danger/10 text-danger',
        tone === 'warning' && 'text-warning border-amber-500/40 bg-amber-500/10'
      )}
    >
      {children}
    </span>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="border-danger/40 bg-danger/10 text-danger rounded-lg border px-3 py-2 text-sm"
    >
      {children}
    </p>
  );
}
