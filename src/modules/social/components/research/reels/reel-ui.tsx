'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { usd } from '../../../lib/ai-team.client';
import { lengthLabel } from '../../../lib/research-reels';
import { shortNumber } from '../../../lib/trends.client';
import type { ReelNumbers } from '../../../types/research';

/** iPhones zoom the page in when somebody types in a field with smaller letters. */
export const phoneFieldClass =
  '[&_input]:text-base [&_textarea]:text-base sm:[&_input]:text-sm sm:[&_textarea]:text-sm';

/** Says the cost before a press. */
export function CostLine({ amount, keyOf }: { amount: number; keyOf: string }) {
  return (
    <p className="text-muted-foreground text-xs">
      About {usd(amount)}, on {keyOf}.
    </p>
  );
}

export function CopyText({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2000);
  }
  return (
    <Button variant="secondary" onClick={() => void copy()}>
      {state === 'done' ? (
        <Check aria-hidden className="size-4" />
      ) : (
        <Copy aria-hidden className="size-4" />
      )}
      <span role="status">
        {state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy as text'}
      </span>
    </Button>
  );
}

/** "1.2K views, 40 likes, 3 comments"; what Instagram hides is left out. */
export function numbersLine({ views, likes, comments }: ReelNumbers): string {
  const parts: [number | null, string][] = [
    [views, 'views'],
    [likes, 'likes'],
    [comments, 'comments'],
  ];
  return parts
    .flatMap(([value, word]) => (value === null ? [] : `${shortNumber(value)} ${word}`))
    .join(', ');
}

export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export const secondsLabel = (seconds: number | null) => (seconds ? lengthLabel(seconds) : null);
