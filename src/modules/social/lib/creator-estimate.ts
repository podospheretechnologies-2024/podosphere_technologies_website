import type { CreatorEstimate } from '../types/creators';
import type { MoneyPart } from './money-parts';

const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * What a collaboration costs by the numbers the team typed: fee, share of the tracked sales, value of
 * the product. `sales` are the sure and likely ones; amounts in another currency than the store's
 * cannot be compared, so then there is no ratio.
 */
export function estimateCost(
  deal: { feeAmount: number | null; commissionPercent: number | null; productValue: number | null },
  sales: readonly MoneyPart[],
  currency: string
): CreatorEstimate {
  const own = sales.find((part) => part.currency === currency)?.amount ?? 0;
  const commission = (own * (deal.commissionPercent ?? 0)) / 100;
  const cost = cents((deal.feeAmount ?? 0) + commission + (deal.productValue ?? 0));
  const isComparable = sales.every((part) => part.currency === currency);
  return { cost, salesPerUnit: cost > 0 && isComparable ? cents(own / cost) : null };
}
