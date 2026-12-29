import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { COMPARE_ROWS, highestIn } from '../../../lib/research-data';
import type { CompareAccount } from '../../../types/research';
import { AccountName, AccountState, CompareValue, TopPosts, type Removing } from './compare-ui';

interface AccountCardsProps {
  accounts: readonly CompareAccount[];
  onRemove?: (removing: Removing) => void;
}

/** On a phone all about an account; from a tablet up only its best posts, under the table. */
export function AccountCards({ accounts, onRemove }: AccountCardsProps) {
  const highest = COMPARE_ROWS.map((row) => highestIn(row, accounts));
  return (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {accounts.map((account) => (
        <li
          key={account.id}
          className={cn(
            'min-w-0 space-y-3 rounded-lg border p-3',
            account.isOurs ? 'border-primary/40 bg-primary/5' : 'border-border',
            // Nothing to add to the table.
            account.top.length === 0 && 'md:hidden'
          )}
        >
          <div className="space-y-1">
            <h3 className="text-sm">
              <AccountName account={account} />
            </h3>
            <div className="md:hidden">
              <AccountState account={account} />
            </div>
          </div>
          {account.numbers && (
            <dl className="divide-border divide-y text-sm md:hidden">
              {COMPARE_ROWS.map((row, index) => (
                <div key={row.key} className="grid grid-cols-2 gap-3 py-1.5">
                  <dt className="text-muted-foreground min-w-0">
                    {row.label}
                    {row.hint && <span className="block text-xs">{row.hint}</span>}
                  </dt>
                  <dd className="min-w-0 break-words">
                    <CompareValue
                      row={row}
                      numbers={account.numbers!}
                      isHighest={highest[index] === account.id}
                    />
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <TopPosts account={account} />
          {onRemove && !account.isOurs && (
            <Button
              variant="danger-ghost"
              className="-ml-3 md:hidden"
              aria-label={`Remove ${account.handle}`}
              onClick={() => onRemove({ kind: 'account', id: account.id, name: account.handle })}
            >
              Remove
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
