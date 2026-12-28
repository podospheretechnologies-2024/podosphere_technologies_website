import type { ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import {
  PINTEREST_ALT_TEXT_MAX_LENGTH,
  PINTEREST_LINK_MAX_LENGTH,
  PINTEREST_MAX_IMAGES,
  PINTEREST_TITLE_MAX_LENGTH,
} from '../../../../config/channel-options';
import { pinterestProblem } from '../../../../config/publish-rules/pinterest';
import { countVideos } from '../../../../config/publish-rules/types';
import { usePinterestBoards } from '../../../../hooks/use-pinterest-boards';
import type { PostMedia } from '../../../../types/post';
import { PanelFrame } from './panel-frame';
import type { ChannelOptionsPanelProps } from './panel-props';

/** Extra fields of a pin. */
export function PinterestPanel({
  value,
  onChange,
  integration,
  media,
  disabled,
}: ChannelOptionsPanelProps<'pinterest'>) {
  const mediaNote = noteFor(media, value.carousel ?? false);
  const canSwipe = media.length > 1 && countVideos(media) === 0;

  return (
    <PanelFrame integration={integration}>
      <BoardField value={value} onChange={onChange} integration={integration} disabled={disabled} />

      <Field label="Pin title" length={value.title?.length ?? 0} max={PINTEREST_TITLE_MAX_LENGTH}>
        <Input
          value={value.title ?? ''}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
          maxLength={PINTEREST_TITLE_MAX_LENGTH}
          placeholder="Without a title, the first line of the post text is used"
          disabled={disabled}
        />
      </Field>

      <Field label="Link">
        <Input
          type="url"
          inputMode="url"
          value={value.link ?? ''}
          onChange={(event) => onChange({ ...value, link: event.target.value })}
          maxLength={PINTEREST_LINK_MAX_LENGTH}
          placeholder="https:// – the page people open from the pin"
          disabled={disabled}
        />
      </Field>

      <Field
        label="Alt text"
        length={value.altText?.length ?? 0}
        max={PINTEREST_ALT_TEXT_MAX_LENGTH}
      >
        <textarea
          value={value.altText ?? ''}
          onChange={(event) => onChange({ ...value, altText: event.target.value })}
          maxLength={PINTEREST_ALT_TEXT_MAX_LENGTH}
          rows={2}
          placeholder="What the picture shows, for people who cannot see it"
          disabled={disabled}
          className={cn(inputClass, 'h-auto resize-y py-2')}
        />
      </Field>

      {/* Stays visible once it is on, so it can be switched off after images were removed. */}
      {(canSwipe || value.carousel) && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            role="switch"
            checked={value.carousel ?? false}
            onChange={(event) => onChange({ ...value, carousel: event.target.checked })}
            className="mt-1"
            disabled={disabled}
          />
          <span>
            <span className="font-medium">Post all images as a carousel</span>
            <span className="text-muted-foreground block text-xs">
              Pinterest wants all of them in the same shape and takes the first{' '}
              {PINTEREST_MAX_IMAGES}.
            </span>
          </span>
        </label>
      )}

      {mediaNote && <p className="text-muted-foreground text-xs">{mediaNote}</p>}
    </PanelFrame>
  );
}

function BoardField({
  value,
  onChange,
  integration,
  disabled,
}: Pick<ChannelOptionsPanelProps<'pinterest'>, 'value' | 'onChange' | 'integration' | 'disabled'>) {
  const { data, error, isValidating, mutate } = usePinterestBoards(integration.id);
  const boards = data?.boards ?? [];
  const usual = boards.find((board) => board.id === data?.defaultBoardId);
  const picked = boards.find((board) => board.id === value.boardId);
  // Also without the list, the board that was saved with the post stays visible and picked.
  const savedOnly = value.boardId && !picked ? (value.boardName ?? 'Board saved earlier') : null;

  function pick(boardId: string) {
    const board = boards.find((entry) => entry.id === boardId);
    // The saved board that is not in the list is already the value.
    if (boardId && !board) return;
    onChange({ ...value, boardId: board?.id, boardName: board?.name });
  }

  return (
    <div className="space-y-1.5">
      <Field label="Board">
        <select
          value={value.boardId ?? ''}
          onChange={(event) => pick(event.target.value)}
          disabled={disabled}
          aria-busy={isValidating}
          className={cn(inputClass, 'disabled:opacity-50')}
        >
          <option value="">{usual ? `Usual board: ${usual.name}` : 'Usual board'}</option>
          {savedOnly && <option value={value.boardId}>{savedOnly}</option>}
          {boards.map((board) => (
            <option key={board.id} value={board.id}>
              {board.name}
            </option>
          ))}
        </select>
      </Field>
      {error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-danger text-xs">
            Could not load the boards.{error instanceof Error ? ` ${error.message}` : ''}
          </p>
          <Button variant="ghost" size="sm" onClick={() => void mutate()} disabled={isValidating}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <p className="text-muted-foreground text-xs">Loading boards…</p>
      ) : boards.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          This account has no public boards. Add one on Pinterest first.
        </p>
      ) : savedOnly && !data.more ? (
        <p className="text-danger text-xs">
          Pinterest no longer lists this board. Pick another one.
        </p>
      ) : data.more ? (
        <p className="text-muted-foreground text-xs">Only the first boards are listed.</p>
      ) : null}
    </div>
  );
}

function Field({
  label,
  length,
  max,
  children,
}: {
  label: string;
  length?: number;
  max?: number;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {max !== undefined && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {length}/{max}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

/** What becomes of the attached files, or why they cannot be a pin. */
function noteFor(media: PostMedia[], carousel: boolean): string | null {
  if (media.length === 0) return null;
  const problem = pinterestProblem({ content: '', media });
  if (problem) return problem;
  if (countVideos(media) > 0) {
    return media.length > 1
      ? 'Goes out as a video pin; the first image is its cover.'
      : 'Goes out as a video pin; its cover is taken from the first second. Attach an image for another cover.';
  }
  if (media.length === 1) {
    return carousel
      ? 'A carousel needs two images or more, so this goes out as one picture.'
      : null;
  }
  if (!carousel) return 'Only the first image goes out.';
  return media.length > PINTEREST_MAX_IMAGES
    ? `Goes out as a carousel with the first ${PINTEREST_MAX_IMAGES} images; Pinterest takes no more.`
    : 'Goes out as a carousel.';
}
