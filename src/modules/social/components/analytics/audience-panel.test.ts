import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { swr } = vi.hoisted(() => ({ swr: vi.fn() }));
vi.mock('swr', () => ({ default: swr }));
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScope: () => ({ scopeKey: 'c1', selectedClientId: 'c1', clients: [] }),
  useClientScopeKey: () => 'c1',
}));

import { AudiencePanel } from './audience-panel';

const page = () => renderToStaticMarkup(createElement(AudiencePanel));

describe('AudiencePanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says why the numbers are missing when the server answers with an error', () => {
    swr.mockReturnValue({ data: undefined, error: new Error('Database is busy'), mutate: vi.fn() });
    expect(page()).toContain('Failed to load audience data: Database is busy');
  });

  it('asks for the numbers with a fetcher that throws on an error answer', async () => {
    swr.mockReturnValue({ data: undefined, error: undefined, mutate: vi.fn() });
    page();
    const [key, load] = swr.mock.calls[0]!;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"Broken"}', { status: 500 }))
    );
    await expect(load(key)).rejects.toThrow('Broken');
    vi.unstubAllGlobals();
  });
});
