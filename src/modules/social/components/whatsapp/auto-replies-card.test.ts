import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const whatsapp = vi.fn();
const scope = vi.fn();
const role = vi.fn();
vi.mock('../../hooks/use-whatsapp', () => ({ useWhatsApp: () => whatsapp() }));
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScope: () => scope(),
  useClientScopeKey: () => scope().selectedClientId ?? 'all',
}));
vi.mock('../shell/workspace-role-context', () => ({ useWorkspaceRole: () => ({ role: role() }) }));
const rule = {
  id: 'rule-1',
  clientId: null,
  clientName: null,
  name: 'Price',
  matchType: 'keyword',
  pattern: 'price',
  replyType: 'text',
  replyText: 'Price list',
  businessHoursEnabled: false,
  priority: 100,
  active: true,
};
vi.mock('../../hooks/use-whatsapp-auto-replies', () => ({
  WHATSAPP_AUTO_REPLIES_API_ROUTE: '/api',
  useWhatsAppAutoReplies: () => ({ data: [rule] }),
  useWhatsAppAutoReplySwitch: (clientId: string) => ({
    data: { clientId, clientName: 'Asha Stores', enabled: false },
  }),
}));

import { PerClient } from '../shell/per-client';
import { AutoRepliesCard } from './auto-replies-card';

const html = () => renderToStaticMarkup(createElement(AutoRepliesCard));

describe('AutoRepliesCard', () => {
  beforeEach(() => {
    whatsapp.mockReturnValue({ data: { configured: true } });
    scope.mockReturnValue({ selectedClientId: null, clients: [{ id: 'c1', name: 'Asha Stores' }] });
    role.mockReturnValue('ADMIN');
  });

  it('adds no rule while all clients are shown, and lets an admin give an old rule to a client', () => {
    expect(html()).toContain('Pick one client at the top');
    expect(html()).not.toContain('Add rule');
    expect(html()).toContain('Give Price to a client');
    role.mockReturnValue('MEMBER');
    expect(html()).not.toContain('Give Price to a client');
  });

  it('shows the switch of the picked client, which only an admin can press', () => {
    scope.mockReturnValue({ selectedClientId: 'c1', clients: [] });
    expect(html()).toContain('Keyword replies for Asha Stores: Off');
    expect(html()).toContain('Add rule');
    expect(html()).not.toContain('Only admins can change this');
    role.mockReturnValue('MEMBER');
    expect(html()).toContain('Only admins can change this');
  });

  it('stays on the page when Meta does not answer', () => {
    whatsapp.mockReturnValue({ data: undefined, error: undefined });
    expect(html()).toBe('');
    whatsapp.mockReturnValue({ data: undefined, error: new Error('The token is expired') });
    expect(html()).toContain('Keyword auto-replies');
  });
});

describe('PerClient', () => {
  it('starts fresh for another client', () => {
    scope.mockReturnValue({ selectedClientId: 'c1' });
    expect(PerClient({ children: null }).key).toBe('c1');
    scope.mockReturnValue({ selectedClientId: 'c2' });
    expect(PerClient({ children: null }).key).toBe('c2');
  });
});
