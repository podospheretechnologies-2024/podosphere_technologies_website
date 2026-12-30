import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClientRights } from '@/shared/config/client-scope';
import { ClientScopeContext, type ClientScopeContextValue } from '../../hooks/use-client-scope';
import { AssigneeSelect } from './assignee-select';
import { OwnOnlyLine } from './own-only-line';

const rights: ClientRights = { draft: true, publish: true, approve: true, adsView: true };
const limited = { ...rights, ownOnly: { userId: 'me', seeUnassigned: false } };

const line = (clients: { id: string; rights: ClientRights }[] | null, scopeKey = 'a') =>
  renderToStaticMarkup(
    createElement(
      ClientScopeContext.Provider,
      { value: clients && ({ clients, scopeKey } as unknown as ClientScopeContextValue) },
      createElement(OwnOnlyLine, { what: 'leads' })
    )
  );

describe('the line above a list of own chats and leads', () => {
  it('shows only for a client where the person is limited', () => {
    const clients = [
      { id: 'a', rights: limited },
      { id: 'b', rights },
    ];
    expect(line(clients)).toContain('You see your own leads.');
    expect(line(clients, 'b')).toBe('');
  });

  it('is never in the client portal, which has no client switcher', () => {
    expect(line(null)).toBe('');
  });
});

it('who handles it: nobody can be picked only where that is allowed', () => {
  const select = (assigneeId: string | null, allowNobody: boolean) =>
    renderToStaticMarkup(
      createElement(AssigneeSelect, {
        assigneeId,
        assigneeName: null,
        members: [{ id: 'me', name: 'Me' }],
        allowNobody,
        onAssign: () => undefined,
      })
    );
  expect(select('me', true)).toContain('Not assigned');
  expect(select('me', false)).not.toContain('Not assigned');
  // It has nobody now, and the box must be able to say so.
  expect(select(null, false)).toContain('Not assigned');
});
