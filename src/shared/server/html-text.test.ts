import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { htmlToText } from './html-text';

describe('htmlToText', () => {
  it('keeps the words and drops scripts, menus, comments and tags', () => {
    const html = `<nav><a href="/">Home</a></nav><h1>Tea &amp; spice</h1><!-- a > b --><SCRIPT>if (a < b) {}</SCRIPT>
      <p class="x">One<br/>two <b>three</b></p><style>p{}</style><p>1 <> 2</p><footer>Bye</footer>`;
    expect(htmlToText(html)).toBe('Tea & spice\n\nOne\ntwo three\n1 <> 2');
  });

  it('keeps text after a tag or comment that is never closed', () => {
    expect(htmlToText('<p>One</p><script>two <p>three</p>')).toBe('One\ntwo three');
    expect(htmlToText('<p>One</p><!-- two')).toBe('One\n<!-- two');
  });

  it('stays fast on a page made to keep the server busy', () => {
    const started = Date.now();
    for (const piece of ['<', '<!--', '<script>', '<svg><form>', '<p ']) {
      htmlToText(piece.repeat((2 * 1024 * 1024) / piece.length));
    }
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
