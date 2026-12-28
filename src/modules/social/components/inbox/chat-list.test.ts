import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('../../hooks/use-inbox', () => ({ useNow: () => 0 }));

import { NO_INBOX_FILTERS } from '../../lib/inbox.client';
import { ChatFilters } from './chat-filters';
import { ChatList, type ChatListProps } from './chat-list';

const list = (search: string) =>
  renderToStaticMarkup(
    createElement(ChatList, {
      view: 'open',
      search,
      filters: NO_INBOX_FILTERS,
      members: [],
      threads: [],
    } as unknown as ChatListProps)
  );

it('a search without a result offers to clear it', () => {
  expect(list('blue saree')).toContain('Clear filters');
  expect(list('')).not.toContain('Clear filters');
});

function buttons(node: ReactNode): (() => void)[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return [];
  const { onClick, children } = node.props;
  return [...(onClick ? [onClick] : []), ...buttons(children)];
}

it('"Clear filters" is left to the list, which also clears the search', () => {
  const onChange = vi.fn();
  const onClear = vi.fn();
  const [clear] = buttons(
    ChatFilters({
      filters: NO_INBOX_FILTERS,
      onChange,
      onClear,
      labels: [],
      members: [],
      hideAssignee: false,
    })
  );
  clear!();
  expect(onClear).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});
