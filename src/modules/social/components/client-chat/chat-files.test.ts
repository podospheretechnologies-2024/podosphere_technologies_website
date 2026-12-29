import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatFiles } from './chat-files';

const picture = (n: number, url = `/api/social/media/files/${n}.jpg`) => ({
  url,
  name: `photo ${n}.jpg`,
  mimeType: 'image/jpeg',
  size: 1000,
});
const pictures = (count: number) => Array.from({ length: count }, (_, index) => picture(index + 1));
const html = (files: ReturnType<typeof pictures>) =>
  renderToStaticMarkup(createElement(ChatFiles, { files }));
const shown = (out: string) => out.match(/<img /g)?.length ?? 0;

describe('ChatFiles', () => {
  it('shows four pictures of many and says how many more there are', () => {
    expect(shown(html(pictures(4)))).toBe(4);
    expect(html(pictures(4))).not.toMatch(/\+\d/);
    const out = html(pictures(10));
    expect(shown(out)).toBe(4);
    expect(out).toContain('+6');
    expect(out).toContain('Open picture 4 of 10, 6 more after it');
  });

  it('keeps a PDF next to the pictures as a link', () => {
    const plan = {
      ...picture(9, '/files/plan.pdf'),
      name: 'plan.pdf',
      mimeType: 'application/pdf',
    };
    const out = html([picture(1), plan, picture(2)]);
    expect(shown(out)).toBe(2);
    expect(out).toContain('href="/files/plan.pdf"');
  });

  it('counts only pictures with a safe address', () => {
    const out = html([...pictures(2), picture(3, 'javascript:alert(1)')]);
    expect(shown(out)).toBe(2);
    expect(out).toContain('Open picture 2 of 2');
    expect(html([picture(1, 'data:text/html,x')])).toBe('');
  });
});
