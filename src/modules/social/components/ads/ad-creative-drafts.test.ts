import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { swr } = vi.hoisted(() => ({ swr: vi.fn() }));
vi.mock('swr', () => ({ default: swr }));
vi.mock('../../hooks/use-client-scope', () => ({ useClientScopeKey: () => 'c1' }));

import { AdCreativeDrafts } from './ad-creative-drafts';

const draft = (id: string, account: string) => ({
  id,
  adAccountExternalId: account,
  adSetName: 'Lookalike 1%',
  variations: [{ headline: `Headline ${id}`, primaryText: `Text ${id}` }],
  imagePrompt: null,
  // 1 January in India
  createdAt: '2026-12-31T20:00:00.000Z',
});
const page = () => renderToStaticMarkup(createElement(AdCreativeDrafts, { accountId: 'act_1' }));

describe('AdCreativeDrafts', () => {
  it('shows the texts of this ad account only', () => {
    swr.mockReturnValue({ data: { drafts: [draft('a', 'act_1'), draft('b', 'act_2')] } });
    const html = page();
    expect(html).toContain('AI ad drafts (1)');
    expect(html).toContain('Headline a');
    expect(html).toContain('Text a');
    expect(html).toContain('1 Jan 2027');
    expect(html).not.toContain('Headline b');
  });

  it('takes no room without drafts', () => {
    swr.mockReturnValue({ data: undefined });
    expect(page()).toBe('');
  });
});
