import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

let selectedClientId: string | null = null;
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScopeKey: () => selectedClientId ?? 'all',
  useClientScope: () => ({ selectedClientId, clients: [{ id: 'c1', name: 'Shop' }] }),
}));

import { ReportsPanel } from './reports-panel';

it('has its own client filter only while all clients are on screen', () => {
  const page = () => renderToStaticMarkup(createElement(ReportsPanel, { canSend: true }));
  expect(page()).toContain('<option value="c1">Shop</option>');
  selectedClientId = 'c2';
  expect(page()).not.toContain('Shop');
});
