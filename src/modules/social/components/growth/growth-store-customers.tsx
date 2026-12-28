'use client';

import type { StoreCustomers, StoreOrder } from '../../types/store-customers';
import { count, money, useGrowth } from './growth-api';
import { Nothing, Stat, Table } from './growth-store-insights';
import { Empty, ErrorLine, Panel, Pill } from './growth-ui';

/** "PARTIALLY_PAID" → "Partially paid". */
export function statusText(status: string | null): string {
  const words = (status ?? '').replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Customer({ customer, namesVisible }: { customer: StoreOrder['customer']; namesVisible: boolean }) {
  if (!customer) return <>–</>;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {namesVisible && (customer.name ?? 'Name not given')}
      <Pill tone={customer.orders > 1 ? 'good' : 'muted'}>{customer.orders > 1 ? `Repeat, ${customer.orders} orders` : 'New'}</Pill>
      {customer.tier && <Pill tone="info">{customer.tier}</Pill>}
    </span>
  );
}

function Products({ order }: { order: StoreOrder }) {
  return (
    <ul className="flex min-w-56 flex-col items-end gap-1">
      {order.items.map((item, i) => (
        <li key={i} className="flex flex-wrap items-center justify-end gap-1.5">
          <span>
            {item.quantity} × {item.title}
            {item.variant ? ` · ${item.variant}` : ''}
          </span>
          {item.free && <Pill tone="info">Free gift</Pill>}
          {item.giftCard && <Pill tone="info">Gift card</Pill>}
          {item.removed && !order.cancelled && <Pill tone="warn">Returned or removed</Pill>}
        </li>
      ))}
      {order.moreItems && <li className="text-muted-foreground text-xs">and more products</li>}
      {order.giftWrapOrNote && (
        <li>
          <Pill tone="info">Gift wrap or note</Pill>
        </li>
      )}
    </ul>
  );
}

export function StoreCustomersPanels() {
  const { data, error, isLoading } = useGrowth<{ currency: string | null; customers: StoreCustomers } | null>('/shopify/customers');
  if (error) return <ErrorLine error={`Orders and customers: ${error.message}`} />;
  if (isLoading) {
    return (
      <Panel title="Recent orders">
        <Empty>Reading the latest orders from Shopify…</Empty>
      </Panel>
    );
  }
  if (!data) return null;

  const currency = data.currency ?? 'INR';
  const { orders, repeat, together, gifts, errors, namesVisible, days, ordersRead, capped } = data.customers;
  const basis = `${capped ? `Latest ${count(ordersRead)} orders` : `${count(ordersRead)} orders`} of the last ${days} days, without cancelled ones`;
  const hasTier = repeat.top.some((c) => c.tier) || orders.some((o) => o.customer?.tier);

  return (
    <>
      <Panel title="Recent orders">
        <p className="text-muted-foreground text-xs">
          What customers bought, live from Shopify, not saved here.
          {!namesVisible && !errors.customers && ' Names and codes are shown only to people with the Leads right for this client.'}
        </p>
        {errors.customers && <Empty>Customers are not shown in full. {errors.customers}</Empty>}
        {orders.length ? (
          <Table
            headers={['Order', 'Customer', 'Products', 'Status', 'Total']}
            rows={orders.map((o) => ({
              key: o.name,
              cells: [
                <span key="order" className="whitespace-nowrap">
                  {o.name}
                  <br />
                  <span className="text-muted-foreground text-xs">{new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
                </span>,
                <Customer key="customer" customer={o.customer} namesVisible={namesVisible} />,
                <Products key="products" order={o} />,
                o.cancelled ? (
                  <Pill key="status" tone="bad">Cancelled</Pill>
                ) : (
                  <span key="status" className="text-xs">
                    {statusText(o.payment)}
                    <br />
                    {statusText(o.delivery)}
                  </span>
                ),
                <span key="total">
                  {money(o.total, currency)}
                  {o.codes.length > 0 && <span className="text-muted-foreground block text-xs">{o.codes.join(', ')}</span>}
                  {o.paidWithGiftCard && <span className="text-muted-foreground block text-xs">Gift card used</span>}
                </span>,
              ],
            }))}
          />
        ) : (
          <Nothing error={errors.orders}>No orders in the last {days} days.</Nothing>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Repeat customers">
          {!errors.repeat && (
            <p className="text-muted-foreground text-xs">
              {count(repeat.total)} customers ordered twice or more since the store opened. The ones who spent most come first.
            </p>
          )}
          {repeat.top.length ? (
            <Table
              headers={['Customer', 'Loyalty tier', 'Orders', 'Spent']}
              rows={repeat.top.map((c) => ({
                key: c.id,
                cells: [namesVisible ? (c.name ?? 'Name not given') : `Customer ${c.id}`, c.tier ?? '–', count(c.orders), money(c.spent, currency)],
              }))}
            />
          ) : (
            <Nothing error={errors.repeat}>Nobody has ordered twice yet.</Nothing>
          )}
          {!hasTier && !errors.repeat && (
            <p className="text-muted-foreground text-xs">
              No loyalty tier found in Shopify. Smile.io shows one here once its VIP tiers are synced to Shopify. Points stay in the loyalty app.
            </p>
          )}
        </Panel>
        <Panel title="Bought together">
          {!errors.orders && <p className="text-muted-foreground text-xs">{basis}. Good for combos and ads.</p>}
          {together.length ? (
            <Table
              headers={['Products', 'Orders']}
              rows={together.map((pair) => ({ key: pair.products.join('|'), cells: [pair.products.join(' + '), count(pair.orders)] }))}
            />
          ) : (
            <Nothing error={errors.orders}>No two products were in the same order more than once.</Nothing>
          )}
        </Panel>
        <Panel title="Gifts" className="lg:col-span-2">
          {errors.orders ? (
            <Empty>{errors.orders}</Empty>
          ) : (
            <>
              <p className="text-muted-foreground text-xs">{basis}.</p>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Orders with a free gift" value={count(gifts.freeGiftOrders)} />
                <Stat label="Orders with a gift card bought" value={count(gifts.giftCardOrders)} />
                <Stat label="Paid with a gift card" value={count(gifts.paidWithGiftCard)} />
                <Stat label="Gift wrap or note" value={count(gifts.wrapOrNote)} />
              </div>
              {gifts.freeGifts.length > 0 && (
                <Table headers={['Free gift', 'Orders']} rows={gifts.freeGifts.map((g) => ({ key: g.title, cells: [g.title, count(g.orders)] }))} />
              )}
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
