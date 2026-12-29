import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { COMPARE_ROWS, highestIn } from '../../../lib/research-data';
import type { CompareAccount } from '../../../types/research';
import { AccountName, AccountState, CompareValue, type Removing } from './compare-ui';

interface CompareTableProps {
  accounts: readonly CompareAccount[];
  onRemove?: (removing: Removing) => void;
}

/** From a tablet up. A phone gets `AccountCards`. Many accounts scroll inside the box. */
export function CompareTable({ accounts, onRemove }: CompareTableProps) {
  const column = 'w-52 min-w-44 px-3 py-2.5 align-top';
  const first = 'bg-surface sticky left-0 z-10 w-44 min-w-44 px-3 py-2.5 align-top';
  return (
    <div
      role="region"
      aria-label="Accounts side by side"
      tabIndex={0}
      className="border-border focus-visible:outline-primary hidden overflow-x-auto rounded-lg border focus-visible:outline-2 md:block"
    >
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={first}>
              <span className="sr-only">Number</span>
            </th>
            {accounts.map((account) => (
              <th
                key={account.id}
                scope="col"
                className={cn(column, account.isOurs && 'bg-primary/5')}
              >
                <AccountName account={account} />
                <AccountState account={account} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {COMPARE_ROWS.map((row) => {
            const highest = highestIn(row, accounts);
            return (
              <tr key={row.key}>
                <th scope="row" className={cn(first, 'font-medium')}>
                  {row.label}
                  {row.hint && (
                    <span className="text-muted-foreground block text-xs font-normal">
                      {row.hint}
                    </span>
                  )}
                </th>
                {accounts.map((account) => (
                  <td key={account.id} className={cn(column, account.isOurs && 'bg-primary/5')}>
                    {account.numbers ? (
                      <CompareValue
                        row={row}
                        numbers={account.numbers}
                        isHighest={highest === account.id}
                      />
                    ) : (
                      <span className="text-muted-foreground">Not read yet</span>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
          {onRemove && accounts.some(({ isOurs }) => !isOurs) && (
            <tr>
              <td className={first} />
              {accounts.map((account) => (
                <td key={account.id} className={cn(column, account.isOurs && 'bg-primary/5')}>
                  {!account.isOurs && (
                    <Button
                      variant="danger-ghost"
                      className="-ml-4"
                      aria-label={`Remove ${account.handle}`}
                      onClick={() =>
                        onRemove({ kind: 'account', id: account.id, name: account.handle })
                      }
                    >
                      Remove
                    </Button>
                  )}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
