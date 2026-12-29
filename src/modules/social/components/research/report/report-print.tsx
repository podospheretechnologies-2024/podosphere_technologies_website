'use client';

import { createPortal } from 'react-dom';
import { PLAN_FORMAT_LABELS } from '../../../config/research';
import { findingGroups, NUMBER_COLUMNS, sourceLink } from '../../../lib/research-report';
import type { ResearchReport } from '../../../types/research';

const ID = 'research-report-print';

/** Only on paper, and then nothing else: A4, dark text on white whatever the theme of the app is. */
const STYLES = `
#${ID} { display: none; }
@media print {
  @page { size: A4; margin: 16mm; }
  html, body { background: #fff !important; }
  body { display: block !important; }
  body > *:not(#${ID}) { display: none !important; }
  #${ID} { display: block; color: #1f2430; background: #fff; font-size: 10.5pt; line-height: 1.45; }
  #${ID} h1 { font-size: 18pt; font-weight: 700; margin: 0; }
  #${ID} h2 { font-size: 13pt; font-weight: 700; margin: 16pt 0 5pt; break-after: avoid; }
  #${ID} h3 { font-size: 11pt; font-weight: 700; margin: 9pt 0 3pt; break-after: avoid; }
  #${ID} p { margin: 0 0 4pt; overflow-wrap: anywhere; }
  #${ID} ul { list-style: disc; margin: 0; padding-left: 14pt; }
  #${ID} li { margin-bottom: 6pt; break-inside: avoid; }
  #${ID} .soft { color: #5b6270; font-size: 9pt; }
  #${ID} a { color: #1d4ed8; text-decoration: underline; }
  #${ID} table { width: 100%; border-collapse: collapse; font-size: 9pt; }
  #${ID} th, #${ID} td { border: 1px solid #cfd4dc; padding: 4pt 5pt; text-align: left; }
  #${ID} tr { break-inside: avoid; }
}`;

/** Sits next to the app in the page, so that hiding everything else leaves no empty pages. */
export function ReportPrint({
  report,
  client,
  date,
}: {
  report: ResearchReport;
  client: string;
  date: string;
}) {
  if (typeof document === 'undefined') return null;
  const accounts = report.numbers.accounts.filter((account) => account.numbers);
  return createPortal(
    <div id={ID}>
      <style>{STYLES}</style>
      <h1>Research report: {client}</h1>
      <p className="soft">{date}</p>
      {report.summary && <p>{report.summary}</p>}
      {accounts.length > 0 && (
        <>
          <h2>Numbers of the last {report.numbers.days} days</h2>
          <table>
            <thead>
              <tr>
                <th>Account</th>
                {NUMBER_COLUMNS.map(({ label }) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map(({ handle, isOurs, numbers }) => (
                <tr key={handle}>
                  <td>
                    {handle}
                    {isOurs && ' (ours)'}
                  </td>
                  {NUMBER_COLUMNS.map(({ label, value }) => (
                    <td key={label}>{numbers && value(numbers)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {report.findings.length > 0 && <h2>Findings</h2>}
      {findingGroups(report.findings).map((group) => (
        <div key={group.area}>
          <h3>{group.label}</h3>
          <ul>
            {group.findings.map((finding, index) => (
              <li key={index}>
                {!finding.isSeen && <strong>Guess: </strong>}
                {finding.what} {finding.soWhat}
                <div className="soft">
                  Based on:{' '}
                  {finding.sources.map((source, place) => {
                    const { label, href } = sourceLink(source);
                    return (
                      <span key={place}>
                        {place > 0 && ' · '}
                        {href ? <a href={href}>{label}</a> : label}
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {report.mix.length > 0 && (
        <>
          <h2>Mix for the coming month</h2>
          <ul>
            {report.mix.map(({ format, percent, why }) => (
              <li key={format}>
                <strong>
                  {PLAN_FORMAT_LABELS[format]} {percent}%
                </strong>{' '}
                {why}
              </li>
            ))}
          </ul>
        </>
      )}
      {report.ideas.length > 0 && (
        <>
          <h2>Ideas</h2>
          <ul>
            {report.ideas.map((idea) => (
              <li key={idea.id}>
                <strong>{idea.title}</strong>
                {idea.format && ` (${PLAN_FORMAT_LABELS[idea.format].toLowerCase()})`}:{' '}
                {idea.ourVersion}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="soft">
        Written by AI from the sources named. News search by the GDELT Project,
        https://www.gdeltproject.org
      </p>
    </div>,
    document.body
  );
}
