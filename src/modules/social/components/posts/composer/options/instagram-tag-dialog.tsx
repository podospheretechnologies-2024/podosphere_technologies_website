'use client';

import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { INSTAGRAM_MAX_TAGS, type InstagramTag } from '../../../../config/channel-options';
import {
  freePlace,
  isDrag,
  isPictureFull,
  nudge,
  pinProblem,
  placeOfTap,
  toPins,
  toPlace,
  toTags,
  type PinPlace,
  type TagPin,
} from '../../../../lib/tag-pins';
import type { PostMedia } from '../../../../types/post';
import { MediaThumb } from '../media-thumb';

/** A picture of the post, with its number in the carousel. */
export interface TagPicture {
  media: PostMedia;
  slide: number;
}

interface TagDialogProps {
  pictures: TagPicture[];
  /** Only the tags on these pictures. */
  tags: InstagramTag[];
  onSave: (tags: InstagramTag[]) => void;
  onClose: () => void;
}

const nameId = (key: string) => `tag-name ${key}`;

/** Who is where on the pictures. Nothing changes in the post until it is saved. */
export function InstagramTagDialog({ pictures, tags, onSave, onClose }: TagDialogProps) {
  const [opened] = useState(() =>
    toPins(
      tags,
      pictures.map(({ media }) => media.id)
    )
  );
  const [pins, setPins] = useState<TagPin[]>(opened);
  const [shownId, setShownId] = useState(pictures[0]?.media.id);
  /** Problems show once somebody tried to save, not while they still type. */
  const [checked, setChecked] = useState(false);
  /** The field that has to get the focus; a new object each time, so it also works twice. */
  const [focus, setFocus] = useState<{ key: string } | null>(null);
  const count = useRef(0);
  const shown = pictures.find(({ media }) => media.id === shownId) ?? pictures[0];
  const here = pins.filter((pin) => pin.mediaId === shown?.media.id);
  const full = shown ? isPictureFull(pins, shown.media.id) : true;

  useEffect(() => {
    if (focus) document.getElementById(nameId(focus.key))?.focus();
  }, [focus]);

  if (!shown) return null;
  const { media } = shown;

  function add(place: PinPlace) {
    if (full) return;
    count.current += 1;
    const key = `new ${count.current}`;
    setPins((current) => [...current, { key, mediaId: media.id, username: '', ...place }]);
    setFocus({ key });
  }

  function change(key: string, fields: Partial<TagPin>) {
    setPins((current) => current.map((pin) => (pin.key === key ? { ...pin, ...fields } : pin)));
  }

  function remove(key: string) {
    setPins((current) => current.filter((pin) => pin.key !== key));
  }

  function save() {
    const wrong = pins.find((pin) => pinProblem(pin, pins) !== null);
    if (wrong) {
      setChecked(true);
      setShownId(wrong.mediaId);
      setFocus({ key: wrong.key });
      return;
    }
    onSave(toTags(pins));
    onClose();
  }

  const mayClose = () =>
    JSON.stringify(pins) === JSON.stringify(opened) ||
    window.confirm('Close without saving? The people you tagged just now are lost.');

  return (
    <Modal
      open
      size="lg"
      title="Tag people"
      description="Tap the picture where somebody is, then type their Instagram name. Drag a number to move it."
      onClose={onClose}
      mayClose={mayClose}
    >
      <div className="space-y-4">
        {pictures.length > 1 && (
          <div role="group" aria-label="Picture" className="flex flex-wrap gap-2">
            {pictures.map((picture) => {
              const amount = pins.filter((pin) => pin.mediaId === picture.media.id).length;
              const active = picture === shown;
              return (
                <button
                  key={picture.media.id}
                  type="button"
                  onClick={() => setShownId(picture.media.id)}
                  aria-pressed={active}
                  aria-label={`Slide ${picture.slide}, ${amount} tagged`}
                  className={cn(
                    'relative size-14 overflow-hidden rounded-md transition',
                    active ? 'ring-primary ring-offset-surface ring-2 ring-offset-2' : 'opacity-70'
                  )}
                >
                  <MediaThumb media={picture.media} sizes="56px" />
                  <span className="absolute top-0.5 left-0.5 flex size-5 items-center justify-center rounded-full bg-black/70 text-[11px] font-semibold text-white tabular-nums">
                    {picture.slide}
                  </span>
                  {amount > 0 && (
                    <span className="bg-primary text-primary-foreground absolute right-0.5 bottom-0.5 rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
                      {amount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="grid items-start gap-4 sm:grid-cols-2">
          <PinnedPicture
            media={media}
            pins={here}
            full={full}
            onTap={add}
            onMove={(key, place) => change(key, place)}
            onRemove={remove}
            onPick={(key) => setFocus({ key })}
          />

          <div className="space-y-3">
            {here.length === 0 && (
              <p className="text-muted-foreground text-sm">Nobody is tagged on this picture yet.</p>
            )}
            <ol className="max-h-[45vh] space-y-3 overflow-y-auto p-0.5">
              {here.map((pin, index) => (
                <PinRow
                  key={pin.key}
                  pin={pin}
                  number={index + 1}
                  problem={checked ? pinProblem(pin, pins) : null}
                  onChange={(fields) => change(pin.key, fields)}
                  onRemove={() => remove(pin.key)}
                  onEnter={save}
                />
              ))}
            </ol>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => add(freePlace(here))}
              disabled={full}
            >
              <Plus className="size-3.5" aria-hidden />
              Add tag
            </Button>
            {full ? (
              <p className="text-muted-foreground text-xs">
                Instagram takes up to {INSTAGRAM_MAX_TAGS} people on one picture.
              </p>
            ) : (
              <p className="text-muted-foreground text-xs pointer-coarse:hidden">
                With the keyboard: &quot;Add tag&quot; puts a tag in the middle. Select its number
                on the picture and move it with the arrow keys.
              </p>
            )}
          </div>
        </div>

        <div className="border-border flex justify-end gap-2 border-t pt-4">
          <Button
            variant="ghost"
            onClick={() => {
              if (mayClose()) onClose();
            }}
          >
            Cancel
          </Button>
          <Button onClick={save}>Save tags</Button>
        </div>
      </div>
    </Modal>
  );
}

function PinnedPicture({
  media,
  pins,
  full,
  onTap,
  onMove,
  onRemove,
  onPick,
}: {
  media: PostMedia;
  pins: TagPin[];
  full: boolean;
  onTap: (place: PinPlace) => void;
  onMove: (key: string, place: PinPlace) => void;
  onRemove: (key: string) => void;
  onPick: (key: string) => void;
}) {
  /** Where a finger or the mouse took hold of a pin. */
  const held = useRef<{ clientX: number; clientY: number } | null>(null);
  const dragged = useRef(false);
  return (
    <div className="text-center">
      <div className="relative inline-block max-w-full">
        {/* A tap needs a place, so for the keyboard there is "Add tag". */}
        {/* eslint-disable-next-line @next/next/no-img-element -- the box has to be the picture's own shape */}
        <img
          src={media.url}
          alt={media.alt ?? 'The picture to tag people on'}
          draggable={false}
          onClick={(event) => onTap(placeOfTap(event.currentTarget.getBoundingClientRect(), event))}
          className={cn(
            'block max-h-[45vh] max-w-full rounded-lg select-none sm:max-h-[55vh]',
            !full && 'cursor-crosshair'
          )}
        />
        {pins.map((pin, index) => (
          <button
            key={pin.key}
            type="button"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              held.current = { clientX: event.clientX, clientY: event.clientY };
              dragged.current = false;
            }}
            onPointerMove={(event) => {
              if (!held.current || !(dragged.current || isDrag(held.current, event))) return;
              dragged.current = true;
              // The box around the picture is as large as the picture.
              const box = event.currentTarget.parentElement!.getBoundingClientRect();
              onMove(pin.key, placeOfTap(box, event));
            }}
            onLostPointerCapture={() => {
              held.current = null;
            }}
            onClick={(event) => {
              // Letting go of a pin can be a click too, but nobody wants to type then. A click of
              // the keyboard has no detail.
              if (!dragged.current || event.detail === 0) onPick(pin.key);
              dragged.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                onRemove(pin.key);
                return;
              }
              const place = nudge(pin, event.key, event.shiftKey);
              if (!place) return;
              event.preventDefault();
              onMove(pin.key, place);
            }}
            aria-label={`Tag ${index + 1}${pin.username ? `, ${pin.username}` : ''}: ${percent(pin.x)}% from the left, ${percent(pin.y)}% from the top`}
            title="Drag it, or move it with the arrow keys"
            style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
            className="focus-visible:ring-primary absolute flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full border-2 border-white bg-black/80 text-xs font-semibold text-white tabular-nums shadow outline-none focus-visible:ring-4"
          >
            {index + 1}
          </button>
        ))}
      </div>
    </div>
  );
}

const percent = (part: number) => Math.round(part * 100);

function PinRow({
  pin,
  number,
  problem,
  onChange,
  onRemove,
  onEnter,
}: {
  pin: TagPin;
  number: number;
  problem: string | null;
  onChange: (fields: Partial<TagPin>) => void;
  onRemove: () => void;
  onEnter: () => void;
}) {
  return (
    <li className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="bg-foreground text-surface flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums"
        >
          {number}
        </span>
        <Input
          id={nameId(pin.key)}
          value={pin.username}
          onChange={(event) => onChange({ username: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onEnter();
          }}
          placeholder="@name on Instagram"
          aria-label={`Instagram name of tag ${number}`}
          aria-invalid={problem !== null}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove tag ${number}`}
          className="text-muted-foreground hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-md"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-danger pl-8 text-xs">
          {problem}
        </p>
      )}
      <div className="text-muted-foreground flex flex-wrap gap-3 pl-8 text-xs">
        <PlaceField
          label="From left"
          value={pin.x}
          onChange={(x) => onChange({ x })}
          name={`Tag ${number}, percent from the left`}
        />
        <PlaceField
          label="From top"
          value={pin.y}
          onChange={(y) => onChange({ y })}
          name={`Tag ${number}, percent from the top`}
        />
      </div>
    </li>
  );
}

function PlaceField({
  label,
  name,
  value,
  onChange,
}: {
  label: string;
  name: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-1.5">
      {label}
      <input
        type="number"
        min={0}
        max={100}
        value={percent(value)}
        onChange={(event) => {
          // An empty field while somebody types is no place yet.
          if (event.target.value) onChange(toPlace(event.target.valueAsNumber / 100));
        }}
        aria-label={name}
        className="border-border bg-surface text-foreground focus:border-primary h-8 w-14 rounded-md border px-2 tabular-nums outline-none"
      />
      %
    </label>
  );
}
