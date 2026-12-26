import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  addColours,
  findColours,
  findLogos,
  findName,
  manifestUrl,
  parseColour,
  pickPages,
  registrableHost,
  sameSite,
  styleSheetUrls,
} from './brand-research.site';

const HOME = 'https://www.acme.co.in/';

describe('registrableHost', () => {
  it.each([
    ['www.acme.com', 'acme.com'],
    ['shop.acme.co.in', 'acme.co.in'],
    ['acme.in', 'acme.in'],
    ['one.myshopify.com', 'one.myshopify.com'],
    ['10.0.0.1', '10.0.0.1'],
  ])('%s gives %s', (host, expected) => expect(registrableHost(host)).toBe(expected));

  it('keeps two shops on one platform apart', () => {
    expect(sameSite('https://one.myshopify.com', 'https://two.myshopify.com')).toBe(false);
    expect(sameSite('https://a.co.in', 'https://b.co.in')).toBe(false);
  });
});

describe('pickPages', () => {
  const link = (href: string, label = 'x') => `<a class="nav" href="${href}">${label}</a>`;

  it('takes useful pages of the same site, one per topic first', () => {
    const html = [
      link('/products/blue-shirt'),
      link('/products'),
      link('/pages/about-us#team'),
      link('/pages/about-us?ref=footer'),
      link('https://help.acme.co.in/faq'),
      link('https://other.co.in/pricing'),
      link('https://instagram.com/acme/about'),
      link('/company', '<span>About us</span>'),
      link('/contact'),
      link('/collections/all'),
      link('/pricing'),
      link('/services'),
      link('/cart'),
      link('/about.pdf'),
      link('mailto:about@acme.co.in'),
      link('javascript:about()'),
      link('/blog/a-long-story', 'A long story that happens to talk about our services'),
      link('/'),
    ].join('\n');
    expect(pickPages(html, HOME, 6)).toEqual([
      'https://www.acme.co.in/company',
      'https://www.acme.co.in/services',
      'https://www.acme.co.in/pricing',
      'https://www.acme.co.in/products',
      'https://help.acme.co.in/faq',
      'https://www.acme.co.in/contact',
    ]);
    expect(pickPages(html, HOME, 20)).toContain('https://www.acme.co.in/pages/about-us');
    expect(pickPages(html, HOME, 20)).toHaveLength(9);
  });

  it('copes with a page without links and with broken HTML', () => {
    expect(pickPages('<p>Hello</p>', HOME, 6)).toEqual([]);
    expect(pickPages('<a href="/about">About <a href="http://[">', HOME, 6)).toEqual([]);
  });

  it('stays fast on a hostile page', () => {
    const started = Date.now();
    const pieces = ['<a ', '<a>', '<style>', '<meta "', '<a href="/about">', '<!--', '<header>', '<img ', '<link rel=icon>'];
    for (const piece of [...pieces, '<nav></nav><img src=/logo.png>', `<img alt="${' '.repeat(1900)}">`]) {
      const html = piece.repeat(Math.min(200_000, Math.floor(2_000_000 / piece.length)));
      pickPages(html, HOME, 6);
      findColours(html, []);
      findLogos(html, HOME);
      findName(html, HOME);
    }
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('colours', () => {
  it('reads the ways themes write a colour', () => {
    expect(parseColour('#abc')).toBe('#AABBCC');
    expect(parseColour(' #0b1f3a ')).toBe('#0B1F3A');
    expect(parseColour('rgb(97, 43, 211)')).toBe('#612BD3');
    expect(parseColour('rgba(97 43 211 / 50%)')).toBe('#612BD3');
    expect(parseColour('97, 43, 211')).toBe('#612BD3');
    expect(parseColour('300, 0, 0')).toBeNull();
    expect(parseColour('var(--x)')).toBeNull();
  });

  it('puts the theme colour first, then named properties, then the most used', () => {
    const html = `
      <meta name="theme-color" content="#612bd3">
      <style>:root { --color-accent: 216, 45, 126; --gap: 12px; --wp--preset--color--vivid-theme: #cf2e2e }</style>
      <p style="color:#0a7">&#169; &#169; &#169; 2026</p><p style="color:#0a7">x</p>`;
    const css = 'a{color:#e65100}b{color:#e65100}i{color:#e65100}u{color:#333}s{color:#333}em{color:#123abc}';
    expect(findColours(html, [css])).toEqual([
      { hex: '#612BD3', from: 'theme colour' },
      { hex: '#D82D7E', from: '--color-accent' },
      { hex: '#E65100', from: 'used 3 times' },
      { hex: '#00AA77', from: 'used 2 times' },
    ]);
  });

  it('puts more colours after the theme colour and keeps the exact value of the site', () => {
    const site = [
      { hex: '#612BD3', from: 'theme colour' },
      { hex: '#D82D7E', from: '--color-accent' },
      { hex: '#E65100', from: 'used 3 times' },
    ];
    const more = [
      { hex: '#E45303', from: 'from the logo' },
      { hex: '#00AA77', from: 'from the logo' },
    ];
    expect(addColours(site, more)).toEqual([
      site[0],
      { hex: '#E65100', from: 'used 3 times, also from the logo' },
      more[1],
      site[1],
    ]);
    expect(addColours(site, [])).toEqual(site);
  });

  it('finds the manifest', () => {
    expect(manifestUrl('<link rel="manifest" href="/site.webmanifest">', HOME)).toBe(`${HOME}site.webmanifest`);
    expect(manifestUrl('<link rel="icon" href="/a.png">', HOME)).toBeNull();
  });

  it('reads only style sheets of the same site', () => {
    const html = `<link rel="stylesheet" href="/a.css"><link rel='stylesheet' href='https://cdn.other.com/b.css'>
      <link rel="preload" href="/c.css"><link href="//static.acme.co.in/d.css" rel="stylesheet">`;
    expect(styleSheetUrls(html, HOME, 3)).toEqual([
      'https://www.acme.co.in/a.css',
      'https://static.acme.co.in/d.css',
    ]);
  });
});

describe('logos', () => {
  it('prefers structured data, then the share image, then a large icon', () => {
    const data = { '@graph': [{ '@type': 'Organization', logo: { '@type': 'ImageObject', url: '/logo.png' } }] };
    const html = `
      <link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple.png">
      <meta property="og:image" content="https://cdn.x.com/share.jpg?v=1&amp;w=2">
      <script type="application/ld+json">{ broken</script>
      <script type="application/ld+json">${JSON.stringify(data)}</script>`;
    expect(findLogos(html, HOME)).toEqual([
      { url: 'https://www.acme.co.in/logo.png', from: "logo in the site's data" },
      { url: 'https://cdn.x.com/share.jpg?v=1&w=2', from: 'share image' },
      { url: 'https://www.acme.co.in/apple.png', from: 'site icon' },
      { url: 'https://www.acme.co.in/favicon.ico', from: 'site icon' },
    ]);
  });

  const SHARE = '<meta property="og:image" content="/share.png">';

  it('takes the header logo before the share image, the surest first', () => {
    const html = `${SHARE}<!-- <header><img src="/old-logo.png"></header> -->
      <header><img src="/menu.svg" alt="Menu"><img src="/acme-tea.png"><nav>
        <img class="logo" src="data:image/gif;base64,AAAA" data-src="/files/logo.png" alt="Acme"></nav></header>
      <main><img src="/partner-logo.png" alt="Partner logo"></main>
      <footer><nav><img src="/acme-logo-small.png"></nav></footer>`;
    expect(findLogos(html, HOME)).toEqual([
      { url: 'https://www.acme.co.in/files/logo.png', from: 'logo in the page header' },
      { url: 'https://www.acme.co.in/acme-tea.png', from: 'logo in the page header', maxWidth: 500 },
      {
        url: 'https://www.acme.co.in/acme-logo-small.png',
        from: 'logo in the page footer',
        maxWidth: 500,
        fallback: true,
      },
      { url: 'https://www.acme.co.in/share.png', from: 'share image' },
    ]);
  });

  it('takes one logo elsewhere, as a fallback, when it names the site', () => {
    const footer = '<footer><img src="/acme-logo.png"><img src="/visa-logo.png"></footer>';
    expect(findLogos(footer + SHARE, HOME)[0]).toEqual({
      url: 'https://www.acme.co.in/acme-logo.png',
      from: 'logo in the page footer',
      maxWidth: 500,
      fallback: true,
    });
    const data = '<script type="application/ld+json">{"logo":"/gone.png"}</script>';
    expect(findLogos(data + footer.repeat(3), HOME).map(({ url }) => url)).toEqual([
      `${HOME}gone.png`,
      `${HOME}acme-logo.png`,
    ]);
  });

  it('does not take the logos of partners, payment services or menu icons', () => {
    const header = (images: string) => findLogos(`<header>${images}</header>`, HOME).map(({ url }) => url);
    expect(
      header(`<img src="/visa_logo.svg"><img src="/a.png" alt="Bolt, our partner" class="logo">
        <img src="/clients/bolt-logo.png"><img src="/logout.svg"><img src="/x.png" alt="Catalogo">
        <img src="/client/logo.png" alt="Acme, ISO certified">`)
    ).toEqual([`${HOME}client/logo.png`]);
    expect(findLogos('<article><header><img src="/bolt-logo.png"></header></article>', HOME)).toEqual([]);
    expect(findLogos('<footer><img src="/logo.png" alt="Payment partner of Acme"></footer>', HOME)).toEqual([]);
    expect(findName('<header><img src="/logout.png" alt="Logout"></header>', HOME)).toBeNull();
    // A payment service has a website too, and "one" in "phone" is not the site.
    expect(findLogos('<header><img src="/visa-logo.png"></header>', 'https://visa.com/')).toHaveLength(1);
    expect(findLogos('<header><img src="/phone.png"></header>', 'https://one.in/')).toEqual([]);
  });

  it('keeps room for every source and few requests', () => {
    const many = (piece: (index: number) => string) => Array.from({ length: 9 }, (_, index) => piece(index)).join('');
    const data = { logo: ['/d1.png', '/d2.png', '/d3.png'], sponsor: { logo: '/bolt.png' } };
    const logos = findLogos(
      `<script type="application/ld+json">${JSON.stringify(data)}</script>
      <header>${many((index) => `<img src="/logo-${index}.png">`)}</header><footer><img src="/acme-logo.png"></footer>
      ${many((index) => `<meta property="og:image" content="/s${index}.png"><link rel="icon" href="/i${index}.png">`)}`,
      HOME
    );
    expect(logos.map(({ url }) => url.slice(HOME.length))).toEqual([
      'd1.png',
      'd2.png',
      'logo-0.png',
      'logo-1.png',
      's0.png',
      'i0.png',
    ]);
    const sponsor = `<script type="application/ld+json">${JSON.stringify({ sponsor: data })}</script>`;
    expect(findLogos(sponsor, HOME)).toEqual([]);
  });

  it('does not count the host name as a hint', () => {
    expect(findLogos(`<header><img src="${HOME}cart.png"></header>`, HOME)).toEqual([]);
  });

  it('reads the name from the tags, then from the header logo', () => {
    const logo = '<header><img src="/logo.png" alt="Silicon  Acme Logo"></header>';
    const app = '<meta name="application-name" content="Acme App">';
    const site = '<meta property="og:site_name" content=" Acme &amp; Sons ">';
    expect(findName(logo + app + site, HOME)).toEqual({ name: 'Acme & Sons', from: 'site name tag' });
    expect(findName(logo + app, HOME)).toEqual({ name: 'Acme App', from: 'app name tag' });
    expect(findName(logo, HOME)).toEqual({ name: 'Silicon Acme', from: 'text of the header logo' });
    expect(findName('<title>Home | Acme</title>', HOME)).toBeNull();
  });

  it('ignores addresses that are not on the web', () => {
    const html = `<link rel="icon" href="data:image/png;base64,AAAA"><meta property="og:image" content="file:///etc/passwd">`;
    expect(findLogos(html, HOME)).toEqual([]);
  });
});
