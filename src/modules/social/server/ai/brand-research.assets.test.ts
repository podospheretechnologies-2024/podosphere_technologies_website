import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const fetchMock = vi.hoisted(() => vi.fn<(url: URL) => Promise<Response>>());
vi.mock('@/shared/server/request-at', () => ({ requestAt: fetchMock }));
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (host: string) => [
    { address: host === 'inside.test' ? '10.0.0.5' : '93.184.216.34' },
  ]),
}));

import { loadLogo, loadManifestColours, logoColours, rankLogos } from './brand-research.assets';

const LOGO = { url: 'https://acme.in/logo.png', from: 'logo in the page header' };

function answer(body: Buffer | string, type = 'image/png', init: ResponseInit = {}) {
  const bytes = typeof body === 'string' ? body : new Uint8Array(body);
  fetchMock.mockResolvedValue(
    new Response(bytes, { ...init, headers: { 'content-type': type, ...init.headers } })
  );
}

/** A see-through picture with coloured bars. Under the see-through part lies a colour nobody sees. */
async function logo(
  bars: { colour: string; width: number }[],
  size = { width: 300, height: 90 }
): Promise<Buffer> {
  const hidden = { r: 255, g: 0, b: 0, alpha: 0 };
  let left = 0;
  const pictures = bars.map(({ colour, width }) => {
    const bar = { create: { width, height: 60, channels: 4 as const, background: colour } };
    left += width;
    return { input: bar, left: left - width, top: 10 };
  });
  return sharp({ create: { ...size, channels: 4, background: hidden } })
    .composite(pictures)
    .png()
    .toBuffer();
}

describe('brand research pictures', () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('reads the main colours of a logo, the strongest first', async () => {
    answer(
      await logo([
        { colour: '#FFFFFF', width: 100 },
        { colour: '#612BD3', width: 120 },
        { colour: '#6530D0', width: 20 },
        { colour: '#E65100', width: 50 },
      ])
    );
    const loaded = await loadLogo(LOGO);
    expect(loaded).toEqual({ ...LOGO, colours: ['#612BD3', '#E65100'] });
    expect(logoColours([loaded!])).toEqual([
      { hex: '#612BD3', from: 'from the logo' },
      { hex: '#E65100', from: 'from the logo' },
    ]);
  });

  it('keeps a black and white logo but takes no colour from it', async () => {
    answer(
      await logo([
        { colour: '#000000', width: 150 },
        { colour: '#F4F4F4', width: 100 },
      ])
    );
    expect(await loadLogo(LOGO)).toEqual({ ...LOGO, colours: [] });
    answer(
      await sharp(await logo([{ colour: '#222222', width: 200 }]))
        .greyscale()
        .png()
        .toBuffer()
    );
    expect(await loadLogo(LOGO)).toEqual({ ...LOGO, colours: [] });
  });

  it('uses the site icon when the logo has no colour, and never the share image', () => {
    const colours = ['#612BD3'];
    const share = { url: 'https://acme.in/s.png', from: 'share image', colours };
    const icon = { url: 'https://acme.in/i.png', from: 'site icon', colours };
    expect(logoColours([{ ...LOGO, colours: [] }, share])).toEqual([]);
    expect(logoColours([{ ...LOGO, colours: [] }, share, icon])).toEqual([
      { hex: '#612BD3', from: 'from the site icon' },
    ]);
  });

  it('marks a white logo and offers it after the others', async () => {
    answer(await logo([{ colour: '#FFFFFF', width: 200 }]));
    const white = await loadLogo(LOGO);
    expect(white).toEqual({ ...LOGO, colours: [], white: true });
    const dark = { ...LOGO, url: 'https://acme.in/dark.png', colours: ['#612BD3'] };
    const icon = { url: 'https://acme.in/i.png', from: 'site icon', colours: ['#E65100'] };
    const ranked = rankLogos([white, icon, dark]);
    expect(ranked.map(({ url, from }) => [url, from])).toEqual([
      [dark.url, LOGO.from],
      [LOGO.url, `${LOGO.from}, white, for dark backgrounds`],
      [icon.url, 'site icon'],
    ]);
    expect(logoColours(ranked)).toEqual([{ hex: '#612BD3', from: 'from the logo' }]);
    expect(logoColours(rankLogos([white, icon]))).toEqual([{ hex: '#E65100', from: 'from the site icon' }]);
    answer(await logo([]));
    expect(await loadLogo(LOGO)).toBeNull();
  });

  it('uses the footer logo only when no surer one is alive', () => {
    const share = { url: 'https://acme.in/s.png', from: 'share image', colours: [] };
    const footer = { ...LOGO, from: 'logo in the page footer', fallback: true as const, colours: ['#612BD3'] };
    expect(rankLogos([null, footer, share])).toEqual([footer, share]);
    expect(rankLogos([{ ...LOGO, colours: [] }, footer, share])).toEqual([{ ...LOGO, colours: [] }, share]);
  });

  it('takes no colour from a second logo when the first is black', () => {
    const other = { ...LOGO, url: 'https://acme.in/award.png', colours: ['#E65100'] };
    expect(logoColours([{ ...LOGO, colours: [] }, other])).toEqual([]);
  });

  it('reads one picture at a time and refuses 25 million pixels', async () => {
    const create = { width: 5000, height: 5000, channels: 3 as const, background: '#612BD3' };
    answer(await sharp({ create }).png().toBuffer());
    await expect(loadLogo(LOGO)).rejects.toThrow(/pixel limit/);
    const small = await logo([{ colour: '#612BD3', width: 200 }]);
    fetchMock.mockImplementation(async (url) => {
      const isBroken = String(url).endsWith('broken.png');
      const body = new Uint8Array(isBroken ? small.subarray(0, small.length / 2) : small);
      return new Response(body, { headers: { 'content-type': 'image/png' } });
    });
    const results = await Promise.allSettled([
      loadLogo({ ...LOGO, url: 'https://acme.in/broken.png' }),
      loadLogo(LOGO),
    ]);
    // A broken one does not hold up the next.
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
  });

  it('leaves out placeholders, and wide pictures with a weak hint', async () => {
    const wide = await logo([{ colour: '#612BD3', width: 300 }], { width: 900, height: 90 });
    answer(wide);
    expect(await loadLogo({ ...LOGO, maxWidth: 500 })).toBeNull();
    answer(wide);
    expect(await loadLogo(LOGO)).toMatchObject({ colours: ['#612BD3'] });
    answer(
      await sharp({ create: { width: 1, height: 1, channels: 3, background: '#612BD3' } })
        .png()
        .toBuffer()
    );
    expect(await loadLogo(LOGO)).toBeNull();
  });

  it('leaves out dead pictures', async () => {
    answer('Not found', 'image/png', { status: 404 });
    expect(await loadLogo(LOGO)).toBeNull();
    answer('<html>Not found</html>', 'text/html');
    expect(await loadLogo(LOGO)).toBeNull();
    answer('', 'image/png');
    expect(await loadLogo(LOGO)).toBeNull();
    answer(Buffer.alloc(2 * 1024 * 1024 + 1), 'image/svg+xml');
    expect(await loadLogo(LOGO)).toBeNull();
    const whole = await logo([{ colour: '#612BD3', width: 200 }]);
    answer(whole.subarray(0, whole.length / 2));
    await expect(loadLogo(LOGO)).rejects.toThrow();
  });

  it('does not unpack a small file with a huge picture', async () => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(30_000, 0);
    header.writeUInt32BE(30_000, 4);
    header.set([8, 2], 8);
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
    };
    const real = await logo([]);
    const bomb = Buffer.concat([
      real.subarray(0, 8),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync('')),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    // The checksum of IHDR, so that only the size can be the reason.
    bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29);
    answer(bomb);
    await expect(loadLogo(LOGO)).rejects.toThrow(/pixel limit/);
  });

  it('offers an SVG logo without drawing it, and not one that poses as a PNG', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><rect width="9" height="9" fill="red"/></svg>';
    answer(svg, 'image/svg+xml; charset=utf-8');
    expect(await loadLogo(LOGO)).toEqual({ ...LOGO, colours: [] });
    answer(svg, 'image/png');
    expect(await loadLogo(LOGO)).toBeNull();
  });

  it('refuses a private address in a logo or manifest, also after a redirect', async () => {
    for (const load of [
      (url: string) => loadLogo({ ...LOGO, url }),
      (url: string) => loadManifestColours(url),
    ]) {
      fetchMock.mockReset();
      await expect(load('https://inside.test/x')).rejects.toThrow(/private address/);
      expect(fetchMock).not.toHaveBeenCalled();
      answer('', 'text/plain', { status: 302, headers: { location: 'http://inside.test/admin' } });
      await expect(load('https://acme.in/x')).rejects.toThrow(/private address/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('reads the theme colour of the manifest and nothing else', async () => {
    const read = (manifest: unknown, init?: ResponseInit) => {
      answer(
        typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
        'application/manifest+json',
        init
      );
      return loadManifestColours('https://acme.in/site.webmanifest');
    };
    expect(await read({ theme_color: '#612bd3', background_color: '#e65100' })).toEqual([
      { hex: '#612BD3', from: 'from the web app settings' },
    ]);
    for (const manifest of [{ theme_color: '#000000' }, { theme_color: { a: 1 } }, null, []]) {
      expect(await read(manifest)).toEqual([]);
    }
    expect(await read({ theme_color: '#612bd3' }, { status: 404 })).toEqual([]);
    await expect(read('{ broken')).rejects.toThrow();
  });
});
