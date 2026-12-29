import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { newsTopic, newsUrl, readArticles, searchNews } from './news';

const article = (over: object = {}) => ({
  url: 'https://www.dailyweave.example/silk-week',
  title: 'Silk week opens in the old city , with looms',
  seendate: '20261229T061500Z',
  ...over,
});
const answer = (articles: object[]) => JSON.stringify({ articles });

describe('newsTopic', () => {
  it('leaves only words, so that nobody can add a command of the search', () => {
    expect(newsTopic('"silk" OR (theme:TERROR) -cotton domain:x.com')).toBe(
      'silk theme TERROR cotton domain x'
    );
    expect(newsTopic('  hand-made   sarees ')).toBe('hand made sarees');
    expect(newsTopic('***')).toBe('');
  });
});

describe('newsUrl', () => {
  it('looks for a phrase in India', () => {
    const query = new URL(newsUrl('silk sarees', { india: true })).searchParams;
    expect(query.get('query')).toBe('"silk sarees" sourcecountry:india');
    expect(query.get('timespan')).toBe('1m');
    expect(new URL(newsUrl('sarees', { india: false })).searchParams.get('query')).toBe('sarees');
  });
});

describe('readArticles', () => {
  it('keeps title, link, site and date', () => {
    expect(readArticles(answer([article()]))).toEqual([
      {
        title: 'Silk week opens in the old city, with looms',
        url: 'https://www.dailyweave.example/silk-week',
        site: 'dailyweave.example',
        date: '2026-12-29',
      },
    ]);
  });

  it('drops bad links, repeats and bad news, and stops at six', () => {
    const items = readArticles(
      answer([
        article({ url: 'javascript:alert(1)' }),
        article({ url: 'ftp://files.example/a' }),
        article({ url: 'https://a.example/1', title: 'Three killed in a loom fire' }),
        article(),
        article({ url: 'https://copy.example/same-title' }),
        article({ url: 'https://www.dailyweave.example/silk-week?utm=1', title: 'Another title' }),
        ...Array.from({ length: 9 }, (_, index) =>
          article({ url: `https://b.example/${index}`, title: `Loom story ${index}` })
        ),
      ])
    );
    expect(items).toHaveLength(6);
    expect(items[0].site).toBe('dailyweave.example');
    expect(items[1].title).toBe('Loom story 0');
  });

  it('takes an empty answer, and says when the answer is a sentence', () => {
    expect(readArticles('{}')).toEqual([]);
    expect(() => readArticles('The specified phrase is too short.')).toThrow('Try other words');
  });
});

describe('searchNews', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-29T06:00:00Z') });
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks one after the other with a pause, and turns a failure into a note', async () => {
    const at: number[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      at.push(Date.now());
      if (url.includes('cotton')) throw new Error('timeout');
      if (url.includes('linen')) return new Response('busy', { status: 429 });
      return new Response(answer([article()]));
    });
    const work = searchNews(['silk sarees', 'cotton', 'linen', '!!']);
    await vi.advanceTimersByTimeAsync(60_000);
    const results = await work;
    expect(results.map(({ topic, items }) => [topic, items.length])).toEqual([
      ['silk sarees', 1],
      ['cotton', 0],
      ['linen', 0],
      ['!!', 0],
    ]);
    expect(results.slice(1).every((result) => result.note)).toBe(true);
    expect(at).toHaveLength(3);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(5000);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(5000);
  });

  it('looks outside India only when India has nothing', async () => {
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(url.includes('sourcecountry') ? '{}' : answer([article()]))
    );
    const work = searchNews(['silk']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await work)[0]).toMatchObject({ note: null, items: [{ date: '2026-12-29' }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
