import 'server-only';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '@/shared/server/http-error';

const CHILD = 'src/modules/social/server/research/pdf-text.child.mjs';
const HEAP_MB = 256;
/** Everything the process holds; what PDF.js unpacks is not part of the heap above. */
const MEMORY_BYTES = 450 * 1024 * 1024;
const MEMORY_LOOK_MS = 200;
const PAGE_BYTES = 4096;
const KILL_MS = 20_000;

const TOO_HEAVY =
  'This PDF is too heavy to read here. Save a smaller one, or write the important parts in a note.';

export interface PdfLimits {
  maxPages: number;
  maxCharacters: number;
  /** After this no more pages are begun, and what was read counts. */
  softMs: number;
}
export type PdfPages =
  { pages: string[]; total: number } | { problem: 'password' | 'open' | 'read' };

/** Memory of a process in bytes; null where the system does not say (not on Linux). */
async function memoryOf(pid: number): Promise<number | null> {
  const statm = await readFile(`/proc/${pid}/statm`, 'utf8').catch(() => null);
  return statm ? Number(statm.split(' ')[1]) * PAGE_BYTES : null;
}

function run(bytes: Uint8Array, limits: PdfLimits): Promise<PdfPages> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        `--max-old-space-size=${HEAP_MB}`,
        path.join(/* turbopackIgnore: true */ process.cwd(), CHILD),
        JSON.stringify(limits),
      ],
      {
        // No key and no password for a process that reads a stranger's file; Windows needs its folder.
        env: { SystemRoot: process.env.SystemRoot } as unknown as NodeJS.ProcessEnv,
        timeout: KILL_MS,
        killSignal: 'SIGKILL',
      }
    );
    const watch = setInterval(async () => {
      const used = child.pid ? await memoryOf(child.pid) : null;
      if (used !== null && used > MEMORY_BYTES) child.kill('SIGKILL');
    }, MEMORY_LOOK_MS);
    const out: Buffer[] = [];
    let problem = '';
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => (problem = `${problem}${chunk}`.slice(0, 1000)));
    child.stdin.on('error', () => undefined); // It ended before it took everything; 'close' says why.
    child.on('error', (error) => {
      clearInterval(watch);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearInterval(watch);
      // Ended by a limit: ours, or that of the heap, where Node stops itself.
      if (signal || code === 134) reject(new HttpError(422, TOO_HEAVY));
      else if (code === 0) resolve(JSON.parse(Buffer.concat(out).toString('utf8')) as PdfPages);
      else reject(new Error(`The PDF process ended early (${code}) ${problem}`));
    });
    child.stdin.end(bytes);
  });
}

let isBusy = false;

/**
 * Reads the pages of a PDF in a process of its own with a limit on memory and time: a small file can
 * unpack to so much that it would stop the website for everybody. One at a time.
 */
export async function readPdfPages(bytes: Uint8Array, limits: PdfLimits): Promise<PdfPages> {
  if (isBusy) {
    throw new HttpError(503, 'Another PDF is being read right now. Try again in a minute.');
  }
  isBusy = true;
  try {
    return await run(bytes, limits);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('[research] the PDF process failed', error);
    throw new HttpError(
      500,
      'PDF files cannot be read right now. Write the important parts in a note.'
    );
  } finally {
    isBusy = false;
  }
}
