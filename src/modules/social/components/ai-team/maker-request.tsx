'use client';

import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  MADE_FORMAT_LABELS,
  MADE_FORMATS,
  MADE_LIMITS,
  type MadeFormat,
} from '../../config/ai-team';
import { TextField } from './team-ui';

interface MakerRequestProps {
  /** Made before, or planned for this post. */
  format: MadeFormat;
  isMade: boolean;
  disabled: boolean;
  busy: boolean;
  /** Said before the press. */
  cost: string;
  onMake: (input: { format: MadeFormat; wish: string }) => Promise<boolean>;
}

/** Asks the maker for a first version, or for a change in a person's own words. */
export function MakerRequest({ format, isMade, disabled, busy, cost, onMake }: MakerRequestProps) {
  const [wish, setWish] = useState('');
  const [picked, setPicked] = useState<MadeFormat | null>(null);
  const wanted = picked ?? format;
  const nothingAsked = isMade && !wish.trim() && wanted === format;

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void onMake({ format: wanted, wish }).then((started) => {
          if (!started) return;
          setWish('');
          setPicked(null);
        });
      }}
    >
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        <SegmentedControl
          label="Make it as"
          options={MADE_FORMATS.map((value) => ({ value, label: MADE_FORMAT_LABELS[value] }))}
          value={wanted}
          onChange={setPicked}
          disabled={disabled}
        />
        <TextField
          label={isMade ? 'What should be different?' : 'A wish for the maker (optional)'}
          value={wish}
          rows={3}
          maxLength={MADE_LIMITS.wish}
          placeholder={
            isMade ? 'Shorter titles, and start with the price' : 'Show it as a checklist'
          }
          onChange={setWish}
        />
        <Button
          type="submit"
          variant={isMade ? 'secondary' : 'ai'}
          size={isMade ? 'sm' : 'md'}
          disabled={disabled || nothingAsked}
        >
          <Sparkles aria-hidden className="size-4" />
          {busy ? 'Starting…' : isMade ? 'Ask the maker to change it' : 'Make this post'}
        </Button>
      </fieldset>
      <p className="text-muted-foreground text-xs">{cost}</p>
    </form>
  );
}
