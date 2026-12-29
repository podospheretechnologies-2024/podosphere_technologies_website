// Started by pdf-text.process.ts: one PDF in, the text of its pages out, then the process ends.
// Plain JavaScript, because the web process of the server cannot start TypeScript.
import { buffer } from 'node:stream/consumers';
import { extractText, getDocumentProxy } from 'unpdf';

/** Pages read at once, so that the text limit and the time limit are looked at in between. */
const BATCH = 5;

async function readPages(bytes, { maxPages, maxCharacters, softMs }) {
  const start = performance.now();
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    return { problem: error?.name === 'PasswordException' ? 'password' : 'open' };
  }
  const total = pdf.numPages;
  const last = Math.min(total, maxPages);
  const pages = [];
  let length = 0;
  while (pages.length < last && length <= maxCharacters) {
    const numbers = Array.from(
      { length: Math.min(BATCH, last - pages.length) },
      (_, index) => pages.length + index + 1
    );
    let text;
    try {
      ({ text } = await extractText(pdf, { pages: numbers, mergePages: false }));
    } catch {
      return { problem: 'read' };
    }
    for (const page of text) {
      // One more than what is kept, so that the parent sees that something was cut.
      pages.push(page.slice(0, maxCharacters + 1));
      length += page.length;
    }
    if (performance.now() - start > softMs) break;
  }
  return { pages, total };
}

const answer = await readPages(await buffer(process.stdin), JSON.parse(process.argv[2]));
process.stdout.write(JSON.stringify(answer), () => process.exit(0));
