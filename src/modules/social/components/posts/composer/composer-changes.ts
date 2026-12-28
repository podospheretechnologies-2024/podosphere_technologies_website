import type { OptionsByChannel } from './channel-options';
import type { RecurrenceDraft } from './recurrence-picker';
import type { ThreadItemDraft } from './thread-item-editor';

export const CLOSE_QUESTION = 'Close without saving? What you changed in this post is lost.';

export interface ComposerContent {
  selectedIds: string[];
  items: ThreadItemDraft[];
  tagIds: string[];
  firstComment: string;
  options: OptionsByChannel;
  recurrence: RecurrenceDraft;
  date: string;
  /** Alt texts that were typed and are not saved yet, by media id. */
  altTexts?: Record<string, string>;
}

function snapshot({ selectedIds, items, tagIds, ...rest }: ComposerContent): string {
  return JSON.stringify({
    ...rest,
    selectedIds: [...selectedIds].sort(),
    tagIds: [...tagIds].sort(),
    items: items.map(({ content, media, delay }) => [
      content,
      delay,
      media.map((item) => [item.id, item.format]),
    ]),
  });
}

/** True when closing would lose something. `autoText` was filled in by the app, not by a person. */
export function composerChanged(
  opened: ComposerContent,
  now: ComposerContent,
  autoText: string | null
): boolean {
  const [first, ...rest] = now.items;
  const untouched = autoText !== null && first?.content === autoText;
  const items = untouched ? [{ ...first, content: opened.items[0]!.content }, ...rest] : now.items;
  return snapshot(opened) !== snapshot({ ...now, items });
}

/**
 * While a save runs, the post may be scheduled or sent any moment: closing would hide the outcome,
 * and saying that the changes are lost would be untrue. So the dialog waits for it.
 */
export function mayCloseComposer(
  { saving, changed }: { saving: boolean; changed: boolean },
  ask: () => boolean
): boolean {
  if (saving) return false;
  return !changed || ask();
}
