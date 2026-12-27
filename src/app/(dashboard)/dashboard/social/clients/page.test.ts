import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const client = (id: string) => ({
  id,
  name: `Client ${id}`,
  approvers: [{ id: `approver-${id}`, name: 'Asha', email: 'asha@example.com' }],
  adAccounts: [],
  googleAdsAccounts: [],
  integrations: [],
});
const rights = { draft: true, publish: true, adsView: true };

vi.mock('swr', () => ({
  default: ([url]: [string]) => ({
    data: url === '/api/social/clients' ? [client('a'), client('b')] : undefined,
    mutate: vi.fn(),
  }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/modules/social/hooks/use-client-scope', () => ({
  CLIENT_SCOPE_API_ROUTE: '/api/social/client-scope',
  useClientScopeKey: () => 'all',
  useClientScope: () => ({
    clients: [
      { id: 'a', name: 'Client a', rights: { ...rights, approve: true } },
      { id: 'b', name: 'Client b', rights: { ...rights, approve: false } },
    ],
  }),
}));
vi.mock('@/modules/social/components/clients/portal-access-modal', () => ({
  PortalAccessModal: () => null,
}));

import ClientsPage from './page';

describe('Clients page', () => {
  const page = renderToStaticMarkup(createElement(ClientsPage));
  const rows = page.split('<tr').slice(2);

  it('offers the client’s way in only for clients this person may approve for', () => {
    const buttons = ['Copy Magic Link', 'Login as client', 'Revoke link'];
    expect(rows.map((row) => buttons.filter((label) => row.includes(label)))).toEqual([
      buttons,
      [],
    ]);
    expect(rows.every((row) => row.includes('Edit links'))).toBe(true);
  });

  it('lets a narrow screen scroll sideways to the buttons', () => {
    const box = /<div class="([^"]*)"><table class="([^"]*)"/.exec(page)!;
    expect(box[1]).toContain('overflow-x-auto');
    expect(box[1]).not.toContain('overflow-hidden');
    expect(box[2]).toContain('min-w-');
  });
});
