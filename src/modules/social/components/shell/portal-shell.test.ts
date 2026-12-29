import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/portal/reports' }));
vi.mock('../../hooks/use-client-chat', () => ({ usePortalChatUnread: () => 3 }));

import { PortalShell, type PortalNavItem } from './portal-shell';

const IDS = ['overview', 'content', 'agent', 'reports', 'chat', 'leads'] as const;
const nav: PortalNavItem[] = IDS.map((id) => ({ id, label: id, href: `/portal/${id}` }));

it('the phone bar ends with More, and keeps the unread mark on Chat', () => {
  const html = renderToStaticMarkup(
    createElement(PortalShell, {
      branding: { name: 'Agency', logoUrl: null, primaryColor: '', portalTitle: 'Portal' },
      nav,
    } as Parameters<typeof PortalShell>[0])
  );
  const bar = html.slice(html.indexOf('aria-label="Main tabs"'));
  const words = bar
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^.*?> /, '')
    .trim();
  expect(words).toBe('overview content 3 unread chat leads More');
});
