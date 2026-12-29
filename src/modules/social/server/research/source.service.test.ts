import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    socialResearchSource: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    socialIntegration: { findMany: vi.fn() },
    socialAiTeamJob: { findMany: vi.fn() },
    socialCompetitor: { count: vi.fn() },
    socialCompetitorSite: { count: vi.fn() },
    socialTrendItem: { count: vi.fn() },
    socialExternalPost: { count: vi.fn() },
  },
}));
vi.mock('@/shared/server/rate-limit', () => ({ assertRateLimitOf: vi.fn() }));
vi.mock('../ai/brand-kit.service', () => ({ brandKitService: { get: vi.fn() } }));
vi.mock('../ai/web-page', () => ({ fetchWebPage: vi.fn() }));

import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { SOURCE_LIMITS } from '../../config/research';
import { brandKitService } from '../ai/brand-kit.service';
import { fetchWebPage } from '../ai/web-page';
import { unreadableLink } from './source-link';
import {
  addSourceSchema,
  editSourceSchema,
  fairShares,
  loadSourceTexts,
  sourceService,
} from './source.service';

const db = prisma as unknown as { $queryRaw: Mock } & Record<string, Record<string, Mock>>;
const source = db.socialResearchSource;
const TENANT = { organizationId: 'org-a', customerId: 'client-a' };
const LONG_PAGE = 'A page about tea with enough words in it. '.repeat(5);
const page = (over = {}) => ({
  url: 'https://tea.example/about',
  title: 'About us',
  text: LONG_PAGE,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  source.count.mockResolvedValue(0);
  source.findMany.mockResolvedValue([]);
});

describe('adding', () => {
  it('names a note by its first words when it has no title', async () => {
    const body = addSourceSchema.parse({ kind: 'note', title: ' ', text: '\n\n# Big sale\nmore' });
    await sourceService.add(TENANT, body, 'user-1');
    expect(source.create).toHaveBeenCalledWith({
      data: {
        ...TENANT,
        createdById: 'user-1',
        kind: 'NOTE',
        title: 'Big sale',
        text: '# Big sale\nmore',
      },
    });
  });

  it('takes a link without https and refuses what is no web address', () => {
    expect(addSourceSchema.parse({ kind: 'link', url: ' tea.example/about ' })).toEqual({
      kind: 'link',
      url: 'https://tea.example/about',
    });
    for (const url of ['', 'tea', 'ftp://tea.example', 'javascript:alert(1)']) {
      expect(addSourceSchema.safeParse({ kind: 'link', url }).success).toBe(false);
    }
    expect(addSourceSchema.safeParse({ kind: 'note', text: ' \n ' }).success).toBe(false);
  });

  const addLink = (url: string) => sourceService.add(TENANT, { kind: 'link', url }, 'user-1');

  it('stores the text of a page, and says when a long one was cut', async () => {
    vi.mocked(fetchWebPage).mockResolvedValue(page({ text: 'word '.repeat(4000) }));
    await addLink('https://tea.example/about');
    const { data } = source.create.mock.calls[0][0];
    expect(data).toMatchObject({ ...TENANT, kind: 'LINK', title: 'About us' });
    expect(data.note).toMatch(/first part/);
  });

  it('stores nothing of a page behind a login, a page without text or one that is there', async () => {
    await expect(addLink('https://www.instagram.com/teabrand')).rejects.toThrow(/after a login/);
    expect(fetchWebPage).not.toHaveBeenCalled();
    // A short link that ends at a login.
    vi.mocked(fetchWebPage).mockResolvedValue(page({ url: 'https://www.facebook.com/login' }));
    await expect(addLink('https://sho.rt/x')).rejects.toThrow(/Facebook shows/);
    vi.mocked(fetchWebPage).mockResolvedValue(page({ text: 'Loading' }));
    await expect(addLink('https://tea.example')).rejects.toThrow(/No text could be read/);
    vi.mocked(fetchWebPage).mockRejectedValue(
      new HttpError(400, 'The page answered with status 403')
    );
    await expect(addLink('https://tea.example')).rejects.toThrow(/does not let apps read/);
    source.findMany.mockResolvedValue([{ url: 'https://tea.example/about' }]);
    await expect(addLink('https://tea.example/about')).rejects.toThrow(/already in the list/);
    expect(source.create).not.toHaveBeenCalled();
  });

  it('stops at the limit of a client', async () => {
    source.count.mockResolvedValue(SOURCE_LIMITS.count);
    await expect(
      sourceService.add(TENANT, { kind: 'note', text: 'One more' }, 'user-1')
    ).rejects.toThrow(/At most 40/);
    expect(source.count).toHaveBeenCalledWith({ where: TENANT });
  });

  const upload = (fileName: string, text: string, declaredSize = text.length) =>
    sourceService.addFile(
      TENANT,
      { fileName, body: new Blob([text]).stream(), declaredSize },
      'user-1'
    );

  it('keeps the text of a file under the name of the file', async () => {
    await upload('price_list_2027.csv', 'name,price\ntea,120');
    expect(source.create.mock.calls[0][0].data).toMatchObject({
      ...TENANT,
      kind: 'FILE',
      title: 'price list 2027',
      text: 'name,price\ntea,120',
    });
  });

  it('refuses a file by its name or its size before reading it', async () => {
    await expect(upload('list.xlsx', 'x')).rejects.toMatchObject({ status: 415 });
    await expect(upload('a.txt', 'x', SOURCE_LIMITS.fileBytes + 1)).rejects.toMatchObject({
      status: 413,
    });
    expect(source.create).not.toHaveBeenCalled();
  });
});

describe('changing', () => {
  const row = {
    id: 's1',
    kind: 'LINK',
    title: 'About us',
    url: 'https://tea.example',
    text: 'Old',
  };

  it('touches only what belongs to the client', async () => {
    source.findFirst.mockResolvedValue(null);
    await expect(sourceService.detail(TENANT, 's1')).rejects.toMatchObject({ status: 404 });
    await expect(sourceService.edit(TENANT, 's1', { title: 'x' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(sourceService.readAgain(TENANT, 's1')).rejects.toMatchObject({ status: 404 });
    await sourceService.remove(TENANT, 's1');
    expect(source.findFirst.mock.calls[0][0].where).toEqual({ ...TENANT, id: 's1' });
    expect(source.deleteMany).toHaveBeenCalledWith({ where: { ...TENANT, id: 's1' } });
    expect(source.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the old text when the page cannot be read again, and the title when it can', async () => {
    source.findFirst.mockResolvedValue(row);
    vi.mocked(fetchWebPage).mockRejectedValueOnce(
      new HttpError(400, 'Could not reach tea.example')
    );
    await expect(sourceService.readAgain(TENANT, 's1')).rejects.toThrow(/Could not reach/);
    expect(source.updateMany).not.toHaveBeenCalled();
    vi.mocked(fetchWebPage).mockResolvedValue(page());
    await sourceService.readAgain(TENANT, 's1');
    const { where, data } = source.updateMany.mock.calls[0][0];
    expect(where).toEqual({ ...TENANT, id: 's1' });
    expect(data).not.toHaveProperty('title');
    expect(data.text).toBe(LONG_PAGE.trim());
  });

  it('lets people change the words of a note only', async () => {
    source.findFirst.mockResolvedValue(row);
    await expect(sourceService.edit(TENANT, 's1', { text: 'Mine' })).rejects.toThrow(
      /Only the text/
    );
    const updatedAt = new Date();
    source.findFirst.mockResolvedValue({ ...row, kind: 'NOTE', url: null, updatedAt });
    source.updateMany.mockResolvedValue({ count: 1 });
    await sourceService.edit(
      TENANT,
      's1',
      editSourceSchema.parse({ title: '', text: 'New words' })
    );
    expect(source.updateMany).toHaveBeenCalledWith({
      where: { ...TENANT, id: 's1', updatedAt },
      data: { title: 'New words', text: 'New words' },
    });
  });

  it('does not write over what somebody else changed meanwhile', async () => {
    const saved = { ...row, kind: 'NOTE', url: null, title: 'Tea', text: 'Words of a colleague' };
    source.findFirst.mockResolvedValue(saved);
    source.updateMany.mockResolvedValue({ count: 1 });
    const edit = (text: string) =>
      sourceService.edit(
        TENANT,
        's1',
        editSourceSchema.parse({ text: 'Mine', was: { title: 'Tea', text } })
      );
    await expect(edit('Old words')).rejects.toMatchObject({ status: 409 });
    expect(source.updateMany).not.toHaveBeenCalled();
    await edit(saved.text);
    expect(source.updateMany).toHaveBeenCalledOnce();
    // Somebody was faster between the look and the write.
    source.updateMany.mockResolvedValue({ count: 0 });
    await expect(edit(saved.text)).rejects.toMatchObject({ status: 409 });
  });
});

describe('overview', () => {
  it('lists the sources with their start, and what the app knows', async () => {
    const createdAt = new Date('2026-12-20T06:00:00Z');
    source.findMany.mockResolvedValue([
      { id: 's1', kind: 'NOTE', title: 'A', url: null, note: null, createdAt },
    ]);
    db.$queryRaw.mockResolvedValue([{ id: 's1', opening: 'First\nline', size: BigInt(500) }]);
    vi.mocked(brandKitService.get).mockResolvedValue({ what_we_sell: 'Tea' } as never);
    db.socialIntegration.findMany.mockResolvedValue([{ id: 'ch1' }]);
    db.socialAiTeamJob.findMany.mockResolvedValue([]);
    db.socialCompetitor.count.mockResolvedValue(2);
    db.socialCompetitorSite.count.mockResolvedValue(1);
    db.socialTrendItem.count.mockResolvedValue(0);
    db.socialExternalPost.count.mockResolvedValue(84);

    const { sources, known } = await sourceService.overview(TENANT);
    expect(sources).toEqual([
      {
        id: 's1',
        kind: 'NOTE',
        title: 'A',
        url: null,
        note: null,
        start: 'First line',
        characters: 500,
        createdAt: createdAt.toISOString(),
      },
    ]);
    const lines = Object.fromEntries(known.map((fact) => [fact.key, fact]));
    expect(lines.brand).toMatchObject({ isThere: true, line: expect.stringMatching(/Partly/) });
    expect(lines.posts.line).toBe('84 posts of the last 90 days, with numbers');
    expect(lines.competitors.line).toBe('2 Instagram accounts and 1 website');
    expect(lines.reels.isThere).toBe(false);
    expect(lines.trends.isThere).toBe(false);
  });
});

describe('loadSourceTexts', () => {
  it('gives short texts whole and shares the rest', () => {
    expect(fairShares([10, 100, 100], 90)).toEqual([10, 40, 40]);
    expect(fairShares([10, 20], 90)).toEqual([10, 20]);
    expect(fairShares([], 90)).toEqual([]);
    expect(fairShares([50], 0)).toEqual([0]);
  });

  it('stays within the budget, newest first', async () => {
    const row = (id: string, text: string) => ({ id, title: id, kind: 'NOTE', url: null, text });
    source.findMany.mockResolvedValue([row('new', 'a '.repeat(500)), row('old', 'short')]);
    const texts = await loadSourceTexts(TENANT, 205);
    expect(texts.map(({ id }) => id)).toEqual(['new', 'old']);
    expect(texts[1].text).toBe('short');
    expect(texts.map(({ isCut }) => isCut)).toEqual([true, false]);
    expect(texts[0].text.length).toBeLessThanOrEqual(200);
    expect(source.findMany.mock.calls[0][0].where).toEqual(TENANT);
  });
});

describe('unreadableLink', () => {
  it('tells apart a login, a shared file and a page', () => {
    expect(unreadableLink('https://m.facebook.com/tea')).toMatch(/Facebook/);
    expect(unreadableLink('https://docs.google.com/document/d/1')).toMatch(/shared file/);
    expect(unreadableLink('https://tea.example/menu.PDF')).toMatch(/is a file/);
    expect(unreadableLink('https://notfacebook.com/')).toBeNull();
    expect(unreadableLink('https://tea.example/x.com')).toBeNull();
  });
});
