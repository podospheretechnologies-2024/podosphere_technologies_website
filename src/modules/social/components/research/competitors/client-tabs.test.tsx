import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { competitorsUrl, researchDataUrl } from '../../../lib/research-data.client';
import type {
  AccountNumbers,
  CompareAccount,
  CompetitorCompare,
  ResearchDataOverview,
} from '../../../types/research';
import { CompetitorsTab } from '../competitors-tab';
import { DataTab } from '../data-tab';

const numbers: AccountNumbers = {
  followers: 1200,
  posts: 20,
  postsPerWeek: 2.5,
  mix: { reel: 0.5, carousel: 0.2, picture: 0.3 },
  usual: 30,
  usualRate: 2.5,
  bestKind: 'reel',
  bestDay: 'Monday',
  hiddenLikes: 2,
};
const account = (over: Partial<CompareAccount>): CompareAccount => ({
  id: 'a',
  handle: '@our.tea',
  isOurs: true,
  numbers,
  top: [
    { text: 'Tea', link: null, kind: 'reel', likes: null, comments: 3, date: '2026-12-10T06:00Z' },
  ],
  readAt: '2026-12-19T20:00:00Z',
  problem: null,
  ...over,
});
const compare: CompetitorCompare = {
  canRead: true,
  days: 90,
  accounts: [
    account({}),
    account({
      id: 'b',
      handle: '@other.tea',
      isOurs: false,
      numbers: { ...numbers, followers: 90_000 },
    }),
    account({
      id: 'c',
      handle: '@new.tea',
      isOurs: false,
      numbers: null,
      problem: 'Not read yet.',
    }),
  ],
  sites: [{ id: 's', name: 'other.example', url: 'https://other.example/' }],
};
const data: ResearchDataOverview = {
  sources: [
    {
      id: 's1',
      kind: 'LINK',
      title: 'About us',
      url: 'https://tea.example/about',
      start: 'We sell tea',
      characters: 900,
      note: 'Only the first part of this long page was kept.',
      createdAt: '2026-12-19T20:00:00Z',
    },
  ],
  known: [{ key: 'brand', label: 'Brand kit', line: 'Empty', isThere: false, href: '/x' }],
};

function render(Tab: typeof DataTab | typeof CompetitorsTab, canDraft: boolean): string {
  const fallback = { [competitorsUrl('c1')]: compare, [researchDataUrl('c1')]: data };
  return renderToStaticMarkup(
    <SWRConfig value={{ fallback }}>
      <Tab clientId="c1" canDraft={canDraft} onOpen={vi.fn()} />
    </SWRConfig>
  );
}

describe('CompetitorsTab', () => {
  it('shows our account first and says the best value in words', () => {
    const html = render(CompetitorsTab, true);
    expect(html.indexOf('our.tea')).toBeLessThan(html.indexOf('other.tea'));
    expect(html).toContain('Our account');
    expect(html).toContain('Highest');
    expect(html).toContain('Likes are hidden on 2 of 20 posts');
    expect(html).toContain('likes hidden');
    expect(html).toContain('Not read yet.');
    expect(html).toContain('Remove @other.tea');
    expect(html).not.toContain('Remove @our.tea');
  });

  it('gives somebody who may only look no buttons that change something', () => {
    const html = render(CompetitorsTab, false);
    expect(html).not.toContain('Remove');
    expect(html).not.toContain('<form');
    expect(html).toContain('Next: reels');
  });
});

describe('DataTab', () => {
  it('shows what was read and what is missing', () => {
    const html = render(DataTab, true);
    expect(html).toContain('Write a note');
    expect(html).toContain('Do not paste passwords');
    expect(html).toContain('Read again');
    expect(html).toContain('Only the first part of this long page was kept.');
    expect(html).toContain('Fill in');
  });

  it('is there to read for somebody who may only look', () => {
    const html = render(DataTab, false);
    expect(html).not.toContain('Write a note');
    expect(html).not.toContain('Remove');
    expect(html).toContain('Open');
  });
});
