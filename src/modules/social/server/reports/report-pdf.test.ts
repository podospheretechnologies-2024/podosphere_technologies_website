import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { beforeMoneyText, beforeText, formatMoney } from './report-pdf';

const report = {
  clientName: 'Client A',
  organizationName: 'Agency',
  title: 'Monthly report',
  periodLabel: '1 Jan – 31 Jan 2027',
  body: 'A long enough summary to need hyphenation somewhere in the middle of the line.',
  narrative: null,
  metrics: {
    publishedPosts: 1,
    leads: 2,
    inboxThreads: 3,
    socialReach: 4,
    socialImpressions: 5,
    adSpend: [{ currency: 'INR', amount: 6 }],
    adImpressions: 7,
    adClicks: 8,
    adLeads: 9,
  },
  previous: {
    label: 'December 2026',
    publishedPosts: 2,
    leads: 0,
    inboxThreads: null,
    socialReach: null,
    socialImpressions: 4,
    adSpend: [{ currency: 'INR', amount: 3 }],
    adImpressions: 7,
    adClicks: 4,
    adLeads: 3,
  },
};

describe('monthly report PDF', () => {
  it('writes amounts with letters the font has', () => {
    expect(formatMoney([{ currency: 'INR', amount: 125000 }])).toBe('Rs 1,25,000');
  });

  it('writes one amount per currency', () => {
    const both = [
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 30 },
    ];
    expect(formatMoney(both)).toBe('Rs 1,000 + USD 30');
    expect(formatMoney([])).toBe('Rs 0');
  });

  it('compares with the month before only where a number was saved', () => {
    expect(beforeText(120, 100)).toBe('Month before: 100, +20%');
    expect(beforeText(80, 100)).toBe('Month before: 100, -20%');
    expect(beforeText(5, 0)).toBe('Month before: 0');
    expect(beforeText(5, null)).toBeNull();
    expect(beforeText(5, undefined)).toBeNull();
  });

  it('gives no percentage between two currencies', () => {
    const rupees = [{ currency: 'INR', amount: 1500 }];
    expect(beforeMoneyText(rupees, [{ currency: 'INR', amount: 1000 }])).toBe(
      'Month before: Rs 1,000, +50%'
    );
    expect(beforeMoneyText(rupees, [{ currency: 'USD', amount: 30 }])).toBe('Month before: USD 30');
    expect(beforeMoneyText(rupees, null)).toBeNull();
  });

  it('can be made with the options the worker runs with', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'report-pdf-'));
    const script = path.join(folder, 'render.cjs');
    const source = path.resolve('src/modules/social/server/reports/report-pdf.process.ts');
    writeFileSync(
      script,
      `require(${JSON.stringify(source)}).renderReportPdf(${JSON.stringify(report)})
        .then((pdf) => console.log(pdf.subarray(0, 5).toString()));`
    );
    const out = execFileSync(
      process.execPath,
      ['node_modules/tsx/dist/cli.mjs', '--conditions=react-server', script],
      { encoding: 'utf8' }
    );
    rmSync(folder, { recursive: true });
    expect(out.trim()).toBe('%PDF-');
  }, 30_000);
});
