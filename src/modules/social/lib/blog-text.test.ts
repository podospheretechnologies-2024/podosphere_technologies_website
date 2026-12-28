import { expect, it } from 'vitest';
import { blogText } from './blog-text';

it('turns a blog into readable text and leaves no HTML or script behind', () => {
  const html =
    '<h2 class="x">Care &amp; storage</h2><script>alert(1)</script><p onclick="x()">Silk needs <strong>air</strong>.</p>' +
    '<ul><li>Fold it</li><li>Keep it dry</li></ul><p>Use &lt;b&gt;, it&#39;s fine</p>';
  expect(blogText(html)).toBe(
    "Care & storage\n\nSilk needs air.\n\n• Fold it\n• Keep it dry\n\nUse <b>, it's fine"
  );
});
