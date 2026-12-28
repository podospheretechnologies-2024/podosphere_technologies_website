'use client';

import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { InsightRow, StoreInsights } from '../../types/store-insights';
import { count, money, pct, useGrowth } from './growth-api';
import { Empty, ErrorLine, Panel, Pill } from './growth-ui';

interface InsightsPayload {
  connected: boolean;
  currency: string | null;
  insights: StoreInsights | null;
  insightsAt: string | null;
}

/** "+12%" against the 30 days before; nothing when there is no earlier number to compare with. */
export function changeText(now: number | null, previous: number | null): string | null {
  if (now === null || !previous) return null;
  const change = Math.round(((now - previous) / Math.abs(previous)) * 100);
  return `${change > 0 ? '+' : ''}${change}% vs the 30 days before`;
}

export function Stat({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="bg-surface-muted min-w-0 rounded-lg p-3">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="truncate text-xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-muted-foreground text-xs">{note}</p>}
    </div>
  );
}

export function Table({ headers, rows }: { headers: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead className="text-muted-foreground text-xs">
          <tr className="border-border border-b">
            {headers.map((h, i) => (
              <th key={h} className={cn('px-2 py-1.5 font-medium', i ? 'text-right' : 'text-left')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-border border-b last:border-0">
              {row.cells.map((cell, i) => (
                <td key={headers[i]} className={cn('px-2 py-1.5', i ? 'text-right' : 'max-w-72 break-words')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Why a section has no rows: Shopify's refusal, or simply nothing in these 30 days. */
export function Nothing({ error, children }: { error: string | undefined; children: ReactNode }) {
  return <Empty>{error ?? children}</Empty>;
}

export function StoreInsightsPanels() {
  const { data, error } = useGrowth<InsightsPayload>('/shopify/insights');
  if (error) return <ErrorLine error={error.message} />;
  if (!data?.connected) return null;
  const insights = data.insights;
  if (!insights) {
    return (
      <Panel title="Store insights">
        <Empty>Not read from Shopify yet. They come with the next sync, or press &quot;Sync now&quot; in Setup.</Empty>
      </Panel>
    );
  }

  const currency = data.currency ?? 'INR';
  const { sales, funnel, errors } = insights;
  const ranking = (rows: InsightRow[], noName: string) =>
    rows.map((r) => ({ key: r.name ?? '-', cells: [r.name ?? noName, count(r.orders), money(r.sales, currency)] }));

  return (
    <>
      <Panel title="Store insights">
        <p className="text-muted-foreground text-xs">
          {insights.from} to {insights.to}, always the last 30 days whatever dates are picked above · Shopify Analytics
          {data.insightsAt ? ` · read ${new Date(data.insightsAt).toLocaleString('en-IN')}` : ''}
        </p>
        {sales ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Stat label="Total sales" value={money(sales.totalSales, currency)} note={changeText(sales.totalSales, sales.previousTotalSales)} />
            <Stat label="Orders" value={count(sales.orders)} note={changeText(sales.orders, sales.previousOrders)} />
            <Stat label="Average order" value={money(sales.averageOrder, currency)} />
            <Stat label="Discounts given" value={money(sales.discounts, currency)} />
            <Stat label="Returns" value={money(sales.returns, currency)} />
            <Stat
              label="Returning customers"
              value={sales.returningRate === null ? '–' : `${Math.round(sales.returningRate * 100)}%`}
              note="of customers who ordered"
            />
          </div>
        ) : (
          <Nothing error={errors.sales}>No sales in these 30 days.</Nothing>
        )}
        {funnel ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sessions" value={count(funnel.sessions)} note={changeText(funnel.sessions, funnel.previousSessions)} />
            <Stat label="Added to cart" value={count(funnel.addedToCart)} note={pct(funnel.addedToCart, funnel.sessions)} />
            <Stat label="Reached checkout" value={count(funnel.reachedCheckout)} note={pct(funnel.reachedCheckout, funnel.sessions)} />
            <Stat label="Bought" value={count(funnel.purchased)} note={pct(funnel.purchased, funnel.sessions)} />
          </div>
        ) : (
          <Nothing error={errors.funnel}>No visits in these 30 days.</Nothing>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Best sellers">
          {insights.products.length ? (
            <Table
              headers={['Product', 'Units', 'Orders', 'Sales']}
              rows={insights.products.map((r, i) => ({
                key: `${r.name}-${i}`,
                cells: [r.name, count(r.units ?? null), count(r.orders), money(r.sales, currency)],
              }))}
            />
          ) : (
            <Nothing error={errors.products}>No product sold in these 30 days.</Nothing>
          )}
        </Panel>
        <Panel title="Low stock">
          <p className="text-muted-foreground text-xs">5 or fewer left, active products with stock tracking. Best sellers first: pause their ads or restock.</p>
          {insights.stock.length ? (
            <Table
              headers={['Product', 'SKU', 'Left']}
              rows={insights.stock.map((r, i) => ({
                key: `${r.sku ?? r.product}-${r.variant ?? ''}-${i}`,
                cells: [
                  <span key="name" className="inline-flex flex-wrap items-center gap-1.5">
                    {r.product}
                    {r.variant ? ` · ${r.variant}` : ''}
                    {r.selling && <Pill tone="warn">Selling</Pill>}
                  </span>,
                  r.sku ?? '–',
                  <span key="left" className={r.quantity <= 0 ? 'text-danger font-semibold' : undefined}>
                    {r.quantity}
                  </span>,
                ],
              }))}
            />
          ) : (
            <Nothing error={errors.stock}>Nothing is running out.</Nothing>
          )}
        </Panel>
        <Panel title="New and returning customers">
          {insights.customers.length ? (
            <Table
              headers={['Customers', 'Count', 'Orders', 'Sales']}
              rows={insights.customers.map((r) => ({
                key: r.name ?? '-',
                cells: [r.name ?? 'Not known', count(r.customers ?? null), count(r.orders), money(r.sales, currency)],
              }))}
            />
          ) : (
            <Nothing error={errors.customers}>No orders in these 30 days.</Nothing>
          )}
        </Panel>
        <Panel title="Coupon codes">
          {insights.coupons.length ? (
            <Table headers={['Code', 'Orders', 'Sales']} rows={ranking(insights.coupons, 'No code')} />
          ) : (
            <Nothing error={errors.coupons}>No orders in these 30 days.</Nothing>
          )}
        </Panel>
        <Panel title="Where orders go" className="lg:col-span-2">
          {insights.regions.length ? (
            <Table headers={['State', 'Orders', 'Sales']} rows={ranking(insights.regions, 'Not given')} />
          ) : (
            <Nothing error={errors.regions}>No orders in these 30 days.</Nothing>
          )}
        </Panel>
      </div>
    </>
  );
}
