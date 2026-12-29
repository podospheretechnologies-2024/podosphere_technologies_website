import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ClientScopeContext, useUploadClientId } from './use-client-scope';

function uploadClient(scopeKey: string | null, clientId?: string | null): string {
  const Probe = () => useUploadClientId(clientId) ?? 'nobody';
  const value = scopeKey === null ? null : ({ scopeKey } as never);
  return renderToStaticMarkup(
    createElement(ClientScopeContext.Provider, { value }, createElement(Probe))
  );
}

it('names the client of the screen for an upload, unless another one was chosen', () => {
  expect(uploadClient('client-one')).toBe('client-one');
  expect(uploadClient('client-one', null)).toBe('client-one');
  expect(uploadClient('unassigned')).toBe('unassigned');
  expect(uploadClient('all', 'client-two')).toBe('client-two');
  expect(uploadClient('all')).toBe('nobody');
  expect(uploadClient(null)).toBe('nobody');
});
