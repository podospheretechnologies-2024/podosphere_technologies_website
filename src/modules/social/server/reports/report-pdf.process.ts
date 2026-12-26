import 'server-only';
import { fork } from 'node:child_process';
import path from 'node:path';
import type { MonthlyReportPdfData } from './report-pdf';

const CHILD = 'src/modules/social/server/reports/report-pdf.child.ts';
const TIMEOUT_MS = 60_000;

/**
 * Renders the report in its own short process. The worker runs with `--conditions=react-server`
 * (for `server-only`), where React has no client parts and the PDF library cannot start. The child
 * gets the same start options without conditions. Worker only: it needs the source files.
 */
export function renderReportPdf(data: MonthlyReportPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(/* turbopackIgnore: true */ process.cwd(), CHILD), {
      execArgv: process.execArgv.filter((arg) => !arg.startsWith('--conditions')),
      serialization: 'advanced',
      timeout: TIMEOUT_MS,
    });
    child.once('message', (pdf) => resolve(Buffer.from(pdf as Uint8Array)));
    child.on('error', reject);
    // 'close', not 'exit': it comes after the last message was read, so a finished PDF is not lost.
    child.once('close', (code) => reject(new Error(`The PDF process ended early (${code})`)));
    child.send(data);
  });
}
