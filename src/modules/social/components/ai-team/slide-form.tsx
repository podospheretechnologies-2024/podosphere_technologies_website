'use client';

import { ArrowLeft, ArrowRight, Plus, Trash2, X } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  SLIDE_LAYOUT_LABELS,
  SLIDE_LAYOUTS,
  SLIDE_LIMITS,
  type SlideLayout,
} from '../../config/ai-team';
import type { TeamSlide } from '../../types/ai-team';
import { selectClass } from '../growth/growth-ui';
import { TextField } from './team-ui';

interface SlideFormProps {
  slide: TeamSlide;
  /** From 0. */
  index: number;
  total: number;
  /** A single picture has no order. */
  isCarousel: boolean;
  onChange: (changes: Partial<TeamSlide>) => void;
  onMove: (to: number) => void;
  onAdd: () => void;
  onRemove: () => void;
}

/** The words of one slide. Only the fields its layout shows. */
export function SlideForm({
  slide,
  index,
  total,
  isCarousel,
  onChange,
  onMove,
  onAdd,
  onRemove,
}: SlideFormProps) {
  const layoutId = useId();
  const highlightMissing =
    slide.highlight.trim() !== '' &&
    !slide.title.toLowerCase().includes(slide.highlight.trim().toLowerCase());

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">
          {isCarousel ? `Slide ${index + 1} of ${total}` : 'Words on the picture'}
        </h3>
        {isCarousel && (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              <ArrowLeft aria-hidden className="size-4" />
              Move earlier
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={index === total - 1}
              onClick={() => onMove(index + 1)}
            >
              Move later
              <ArrowRight aria-hidden className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={total >= SLIDE_LIMITS.slides}
              title={
                total >= SLIDE_LIMITS.slides ? `At most ${SLIDE_LIMITS.slides} slides` : undefined
              }
              onClick={onAdd}
            >
              <Plus aria-hidden className="size-4" />
              Add a slide after
            </Button>
            <Button size="sm" variant="danger-ghost" disabled={total <= 1} onClick={onRemove}>
              <Trash2 aria-hidden className="size-4" />
              Remove
            </Button>
          </>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={layoutId} className="block text-sm font-medium">
            Layout
          </label>
          <select
            id={layoutId}
            value={slide.layout}
            onChange={(event) => onChange({ layout: event.target.value as SlideLayout })}
            className={`${selectClass} w-full`}
          >
            {SLIDE_LAYOUTS.map((layout) => (
              <option key={layout} value={layout}>
                {SLIDE_LAYOUT_LABELS[layout]}
              </option>
            ))}
          </select>
        </div>
        <TextField
          // The last slide draws it as a button.
          label={slide.layout === 'closing' ? 'Words on the button' : 'Small label above the title'}
          value={slide.label}
          maxLength={SLIDE_LIMITS.label}
          onChange={(label) => onChange({ label })}
        />
        <TextField
          className="sm:col-span-2"
          label="Title"
          value={slide.title}
          rows={2}
          maxLength={SLIDE_LIMITS.title}
          onChange={(title) => onChange({ title })}
        />
        <TextField
          className="sm:col-span-2"
          label="Words of the title that stand out"
          value={slide.highlight}
          maxLength={SLIDE_LIMITS.title}
          hint={
            highlightMissing
              ? 'These words are not in the title, so nothing stands out.'
              : 'Copy them from the title. Leave it empty for none.'
          }
          onChange={(highlight) => onChange({ highlight })}
        />
        <TextField
          className="sm:col-span-2"
          label="Text"
          value={slide.text}
          rows={3}
          maxLength={SLIDE_LIMITS.text}
          onChange={(text) => onChange({ text })}
        />
        {slide.layout === 'compare' && (
          <>
            <TextField
              label="Left heading"
              value={slide.leftLabel}
              maxLength={SLIDE_LIMITS.sideLabel}
              onChange={(leftLabel) => onChange({ leftLabel })}
            />
            <TextField
              label="Right heading"
              value={slide.rightLabel}
              maxLength={SLIDE_LIMITS.sideLabel}
              onChange={(rightLabel) => onChange({ rightLabel })}
            />
            <TextField
              label="Left text"
              value={slide.leftText}
              rows={3}
              maxLength={SLIDE_LIMITS.sideText}
              onChange={(leftText) => onChange({ leftText })}
            />
            <TextField
              label="Right text"
              value={slide.rightText}
              rows={3}
              maxLength={SLIDE_LIMITS.sideText}
              onChange={(rightText) => onChange({ rightText })}
            />
          </>
        )}
      </div>
      {(slide.layout === 'list' || slide.layout === 'steps') && (
        <SlideItems
          name={slide.layout === 'steps' ? 'Step' : 'Line'}
          items={slide.items}
          onChange={(items) => onChange({ items })}
        />
      )}
    </div>
  );
}

function SlideItems({
  name,
  items,
  onChange,
}: {
  name: 'Step' | 'Line';
  items: string[];
  onChange: (items: string[]) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">
        {name === 'Step' ? 'Steps' : 'Lines of the checklist'}
      </legend>
      {items.map((item, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            aria-label={`${name} ${index + 1}`}
            value={item}
            maxLength={SLIDE_LIMITS.item}
            onChange={(event) =>
              onChange(items.map((old, place) => (place === index ? event.target.value : old)))
            }
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${name.toLowerCase()} ${index + 1}`}
            onClick={() => onChange(items.filter((_, place) => place !== index))}
          >
            <X aria-hidden className="size-4" />
          </Button>
        </div>
      ))}
      {items.length < SLIDE_LIMITS.items && (
        <Button size="sm" variant="secondary" onClick={() => onChange([...items, ''])}>
          <Plus aria-hidden className="size-4" />
          Add a {name.toLowerCase()}
        </Button>
      )}
    </fieldset>
  );
}
