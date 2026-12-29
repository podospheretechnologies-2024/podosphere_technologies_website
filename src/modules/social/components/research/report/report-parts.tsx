import { PLAN_FORMAT_LABELS } from '../../../config/research';
import { findingGroups, NUMBER_COLUMNS } from '../../../lib/research-report';
import type { ReportFinding, ReportNumbers, ResearchReport } from '../../../types/research';
import { Empty, Pill } from '../../growth/growth-ui';
import { SourceList } from './source-list';

const nameOf = ({ handle, isOurs }: ReportNumbers['accounts'][number]) =>
  `${handle}${isOurs ? ' (ours)' : ''}`;

/** Cards on a phone, a table where there is room. Counted by the app, not by the AI. */
export function NumbersPart({ numbers }: { numbers: ReportNumbers }) {
  const rows = numbers.accounts.flatMap((account) =>
    account.numbers
      ? [{ name: nameOf(account), isOurs: account.isOurs, values: account.numbers }]
      : []
  );
  if (rows.length === 0) {
    return <Empty>No numbers yet. Connect Instagram or add a competitor on Instagram.</Empty>;
  }
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 md:hidden">
        {rows.map(({ name, values }) => (
          <li key={name} className="border-border rounded-lg border p-3 text-sm">
            <h4 className="font-semibold break-words">{name}</h4>
            <dl className="mt-1 space-y-0.5">
              {NUMBER_COLUMNS.map(({ label, value }) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right tabular-nums">{value(values)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="border-border hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-muted text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Account
              </th>
              {NUMBER_COLUMNS.map(({ label }) => (
                <th key={label} scope="col" className="px-3 py-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows.map(({ name, isOurs, values }) => (
              <tr key={name} className={isOurs ? 'bg-primary/5' : undefined}>
                <th scope="row" className="px-3 py-2 font-medium break-words">
                  {name}
                </th>
                {NUMBER_COLUMNS.map(({ label, value }) => (
                  <td key={label} className="px-3 py-2 tabular-nums">
                    {value(values)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function FindingsPart({ findings }: { findings: readonly ReportFinding[] }) {
  if (findings.length === 0) return <Empty>No finding passed the checks this time.</Empty>;
  return (
    <div className="space-y-4">
      {findingGroups(findings).map((group) => (
        <div key={group.area} className="space-y-2">
          <h4 className="text-sm font-semibold">{group.label}</h4>
          <ul className="divide-border border-border divide-y rounded-lg border">
            {group.findings.map((finding, index) => (
              <li key={index} className="space-y-1 px-3 py-2.5 text-sm">
                <p className="font-medium break-words">
                  {!finding.isSeen && (
                    <>
                      <Pill tone="warn">Guess</Pill>{' '}
                    </>
                  )}
                  {finding.what}
                </p>
                {finding.soWhat && <p className="break-words">{finding.soWhat}</p>}
                <SourceList sources={finding.sources} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function MixPart({ mix }: { mix: ResearchReport['mix'] }) {
  if (mix.length === 0) return <Empty>The AI gave no mix this time.</Empty>;
  return (
    <ul className="space-y-3 text-sm">
      {mix.map(({ format, percent, why }) => (
        <li key={format} className="space-y-1">
          <p className="flex justify-between gap-3 font-medium">
            <span>{PLAN_FORMAT_LABELS[format]}</span>
            <span className="tabular-nums">{percent}%</span>
          </p>
          <div aria-hidden className="bg-surface-muted h-2 overflow-hidden rounded-full">
            <div className="bg-primary h-full rounded-full" style={{ width: `${percent}%` }} />
          </div>
          {why && <p className="text-muted-foreground break-words">{why}</p>}
        </li>
      ))}
    </ul>
  );
}
