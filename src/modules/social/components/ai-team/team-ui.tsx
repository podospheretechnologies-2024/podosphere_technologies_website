'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import type { AiTeamRole } from '../../config/ai-team';
import { errorText, pageLink } from '../../lib/ai-team.client';

/** Maker and reviewer work on the same list of posts. */
const SECTION_IDS: Record<AiTeamRole, string> = {
  RESEARCHER: 'ai-team-research',
  PLANNER: 'ai-team-plan',
  MAKER: 'ai-team-posts',
  REVIEWER: 'ai-team-posts',
  CLIENT_HELPER: 'ai-team-client',
};

/** A part of the page a role card can jump to. */
export function TeamSection({
  role,
  label,
  children,
}: {
  role: AiTeamRole;
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      id={SECTION_IDS[role]}
      role="region"
      aria-label={label}
      tabIndex={-1}
      className="focus-visible:outline-primary scroll-mt-4 rounded-xl focus-visible:outline-2"
    >
      {children}
    </div>
  );
}

export function goToSection(role: AiTeamRole) {
  const section = document.getElementById(SECTION_IDS[role]);
  if (!section) return;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  section.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  section.focus({ preventScroll: true });
}

export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-danger text-sm break-words">
      {children}
    </p>
  );
}

/** Posts the server left out, with its reasons. */
export function SkippedList({ skipped }: { skipped: readonly string[] }) {
  if (skipped.length === 0) return null;
  return (
    <ul className="text-warning space-y-1 text-xs">
      {skipped.map((reason, index) => (
        <li key={index} className="break-words">
          Left out: {reason}
        </li>
      ))}
    </ul>
  );
}

/** Links to pages that were read, short and safe. */
export function PageLinks({ sources }: { sources: readonly string[] }) {
  const links = sources.flatMap((source) => pageLink(source) ?? []);
  if (links.length === 0) return <span className="text-muted-foreground">No page given</span>;
  return (
    <span className="flex flex-col gap-0.5">
      {links.map(({ href, label }, index) => (
        <a
          key={`${href}:${index}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={href}
          className="text-primary block max-w-full truncate hover:underline"
        >
          {label}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ))}
    </span>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  /** More than one = a text box of that many lines. */
  rows?: number;
  hint?: string;
  placeholder?: string;
  /** Shown only near the limit when it is left out. */
  showCount?: boolean;
  className?: string;
}

/** A labelled text field that says when its limit comes near. */
export function TextField({
  label,
  value,
  onChange,
  maxLength,
  rows = 1,
  hint,
  placeholder,
  showCount,
  className,
}: TextFieldProps) {
  const hintId = useId();
  const nearLimit = maxLength !== undefined && value.length > maxLength * 0.8;
  const count = maxLength !== undefined && (showCount || nearLimit);
  const props = {
    value,
    maxLength,
    placeholder,
    'aria-describedby': hint ? hintId : undefined,
  };
  return (
    <div className={cn('min-w-0', className)}>
      <label className="block space-y-1 text-sm font-medium">
        <span className="flex items-baseline justify-between gap-2">
          {label}
          {count && (
            <span className="text-muted-foreground text-xs font-normal tabular-nums">
              {value.length}/{maxLength}
            </span>
          )}
        </span>
        {rows > 1 ? (
          <textarea
            {...props}
            rows={rows}
            onChange={(event) => onChange(event.target.value)}
            className={cn(inputClass, 'h-auto resize-y py-2 font-normal')}
          />
        ) : (
          <input
            {...props}
            onChange={(event) => onChange(event.target.value)}
            className={cn(inputClass, 'font-normal')}
          />
        )}
      </label>
      {hint && (
        <p id={hintId} className="text-muted-foreground mt-1 text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  busyLabel: string;
  onConfirm: () => Promise<unknown>;
  /** After it worked, and when the person changes their mind. */
  onClose: () => void;
  children: ReactNode;
}

/** Asks before something that others see or that takes the place of something. */
export function ConfirmDialog({
  title,
  confirmLabel,
  busyLabel,
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (confirmError) {
      setError(errorText(confirmError));
      setBusy(false);
    }
  }

  return (
    <Modal open title={title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        {children}
        <Problem>{error}</Problem>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void confirm()}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
