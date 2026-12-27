import { renderMonthlyClientReport, type MonthlyReportPdfData } from './report-pdf';

// Started by report-pdf.process.ts: one report in, one PDF out, then the process ends.
process.once('message', (data: MonthlyReportPdfData) => {
  renderMonthlyClientReport(data).then(
    (pdf) => process.send!(pdf, () => process.exit(0)),
    (error) => {
      console.error('[reports] PDF process failed', error);
      process.exit(1);
    }
  );
});
