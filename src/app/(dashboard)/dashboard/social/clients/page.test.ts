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
  const rows = renderToStaticMarkup(createElement(ClientsPage)).split('<tr').slice(2);

  it('offers the magic link only for clients this person may approve for', () => {
    expect(
      rows.map((row) => [row.includes('Edit links'), row.includes('Copy Magic Link')])
    ).toEqual([
      [true, true],
      [true, false],
    ]);
  });
});
