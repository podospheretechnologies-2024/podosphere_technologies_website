/** Money of several accounts, one amount per currency: rupees are never added to dollars. */
export interface MoneyPart {
  currency: string;
  amount: number;
}

export function moneyParts(rows: MoneyPart[]): MoneyPart[] {
  const byCurrency = new Map<string, number>();
  for (const { currency, amount } of rows) {
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + amount);
  }
  return [...byCurrency]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }));
}

/** The one currency of these accounts; null when there is none or they differ. */
export function oneCurrency(accounts: { currency: string }[]): string | null {
  const all = new Set(accounts.map((account) => account.currency));
  return all.size === 1 ? accounts[0].currency : null;
}

/** "₹1,200 + $30" */
export function formatMoneyParts(parts: MoneyPart[]): string {
  return parts
    .map(({ currency, amount }) =>
      new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      }).format(amount)
    )
    .join(' + ');
}
