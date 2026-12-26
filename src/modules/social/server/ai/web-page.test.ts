import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/public-fetch', async (original) => ({
  ...(await original<typeof import('@/shared/server/public-fetch')>()),
  fetchPublicUrl: vi.fn(),
}));

import { fetchPublicUrl } from '@/shared/server/public-fetch';
import { loadWebPage } from './web-page';

function serve(html: string) {
  vi.mocked(fetchPublicUrl).mockResolvedValue({
    url: new URL('https://acme.in/'),
    response: new Response(html, { headers: { 'content-type': 'text/html' } }),
  });
  return loadWebPage('https://acme.in');
}

describe('loadWebPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the title and the main text', async () => {
    const main = 'We blend tea in Jaipur. '.repeat(30).trim();
    const page = await serve(
      `<head><title lang="en">Acme\n &amp; Sons</title></head><body><p>Menu</p><main><p>${main}</p></main></body>`
    );
    expect(page).toMatchObject({ title: 'Acme & Sons', text: main });
    expect((await serve('<body><p>Short</p></body> x')).text).toBe('Short');
    expect((await serve('<p>No body')).title).toBeNull();
  });

  it('cuts a title that would fill the prompt', async () => {
    const page = await serve(`<title>${'win '.repeat(400_000)}</title><p>Tea</p>`);
    expect(page.title?.length).toBeLessThanOrEqual(300);
  });

  it('stays fast on a page made to keep the server busy', async () => {
    const started = Date.now();
    for (const piece of ['<title', '<title>', '<body ', '<article ', '<main>', '</body>']) {
      await serve(piece.repeat((2 * 1024 * 1024) / piece.length));
    }
    expect(Date.now() - started).toBeLessThan(8_000);
  });
});
