import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PostListItem } from '../../types/post';
import { ChipToolbar } from './calendar-post-chip';

type Action = ReactElement<{ label: string; onClick: () => void }>;

function actionsOf(node: ReactNode): Action[] {
  if (Array.isArray(node)) return node.flatMap(actionsOf);
  if (!isValidElement<{ label?: string; children?: ReactNode }>(node)) return [];
  return [...(node.props.label ? [node as Action] : []), ...actionsOf(node.props.children)];
}

const post = { id: 'p1', group: 'g1', state: 'queue', releaseUrl: null } as PostListItem;
const toolbar = (props: Partial<Parameters<typeof ChipToolbar>[0]>) =>
  actionsOf(ChipToolbar({ post, canManage: true, onOpen: () => {}, ...props }));

describe('ChipToolbar', () => {
  it('duplicates into a new post instead of opening this one', () => {
    const onOpen = vi.fn();
    const onDuplicate = vi.fn();
    toolbar({ onOpen, onDuplicate })
      .find((action) => action.props.label === 'Duplicate')!
      .props.onClick();
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(post);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers no copy to someone who cannot make drafts', () => {
    expect(toolbar({}).map((action) => action.props.label)).toEqual(['Edit', 'Preview']);
  });

  it('offers a copy, but no delete, of a post this person may not change', () => {
    const labels = toolbar({ canManage: false, onDuplicate: () => {}, onDelete: () => {} });
    expect(labels.map((action) => action.props.label)).toEqual(['View', 'Preview', 'Duplicate']);
  });
});
