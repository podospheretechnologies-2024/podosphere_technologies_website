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
  default: (key: [string] | null) => ({
    data: key?.[0] === '/api/social/clients' ? [client('a'), client('b')] : undefined,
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
const workspace = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('@/modules/social/components/shell/workspace-role-context', () => ({
  useWorkspaceRole: () => workspace,
}));
vi.mock('@/modules/social/components/clients/portal-access-modal', () => ({
  PortalAccessModal: () => null,
}));

import ClientsPage from './page';

describe('Clients page', () => {
  const render = (role: string) => {
    workspace.role = role;
    return renderToStaticMarkup(createElement(ClientsPage));
  };
  const rowsOf = (html: string) => html.split('<tr').slice(2);
  const page = render('ADMIN');

  it.each(['ADMIN', 'MEMBER'])(
    'offers the client’s way in only for clients this %s may approve for',
    (role) => {
      const buttons = [
        'Portal access',
        'Portal control',
        'Copy Magic Link',
        'Login as client',
        'Revoke link',
      ];
      expect(
        rowsOf(render(role)).map((row) => buttons.filter((label) => row.includes(label)))
      ).toEqual([buttons, []]);
    }
  );

  it('offers what only an admin can do to admins alone', () => {
    const buttons = ['Edit links', 'Onboard', 'Save as template', 'Delete'];
    const offered = (role: string) =>
      rowsOf(render(role)).map((row) => buttons.filter((label) => row.includes(label)));
    expect(offered('ADMIN')).toEqual([buttons, buttons]);
    expect(offered('MEMBER')).toEqual([[], []]);
    expect(page).toContain('Add Client');
    expect(render('MEMBER')).not.toContain('Add Client');
  });

  it('lets a narrow screen scroll sideways to the buttons', () => {
    const box = /<div class="([^"]*)"><table class="([^"]*)"/.exec(page)!;
    expect(box[1]).toContain('overflow-x-auto');
    expect(box[1]).not.toContain('overflow-hidden');
    expect(box[2]).toContain('min-w-');
  });
});
