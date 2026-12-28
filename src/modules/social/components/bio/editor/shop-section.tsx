'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { BIO_LIMITS } from '../../../config/bio';
import type { ShopProduct } from '../../../types/product-post';
import { pictureOf } from '../../../lib/bio-items';
import { productItem, type ItemDraft } from './bio-draft';
import { ItemFacts, ItemThumb, VariantSelect } from './item-row';
import { PickProducts } from './pick-products';
import { ReorderList } from './reorder-list';
import type { PickSectionProps } from './section';

export const PICK_CLIENT = 'Pick one client in the client switcher at the top first.';

export function ShopSection({ draft, set, now, oneClient }: PickSectionProps) {
  const [open, setOpen] = useState(false);
  const products = draft.items.filter(({ kind }) => kind === 'product');
  const others = draft.items.filter(({ kind }) => kind !== 'product');
  const change = (next: ItemDraft[]) => set({ items: [...next, ...others] });
  const update = (key: string, to: (item: ItemDraft) => ItemDraft) =>
    set((current) => ({
      items: current.items.map((item) => (item.key === key ? to(item) : item)),
    }));
  const room = BIO_LIMITS.products - products.length;

  function add(picked: ShopProduct[]) {
    const fresh = picked.filter(
      ({ id }) => !products.some((item) => item.productId === id && !item.variantId)
    );
    const at = Date.now();
    change([
      ...products,
      ...fresh.map((product) => productItem(product, null, at, crypto.randomUUID())),
    ]);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          Products{' '}
          <span className="text-muted-foreground font-normal">
            {products.length} of {BIO_LIMITS.products}
          </span>
        </h3>
        <Button size="sm" onClick={() => setOpen(true)} disabled={!oneClient || room <= 0}>
          Add products
        </Button>
      </div>
      {!oneClient && <p className="text-muted-foreground text-sm">{PICK_CLIENT}</p>}
      {products.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No products yet. Name, photo and price come from the client’s Shopify store and stay up to
          date by themselves.
        </p>
      ) : (
        <ReorderList
          label="Products"
          items={products}
          nameOf={(item) => item.title}
          onChange={change}
        >
          {(item) => (
            <div className="flex items-center gap-3">
              <ItemThumb url={pictureOf(item)} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <span className="line-clamp-2 text-sm leading-snug font-medium">{item.title}</span>
                <ItemFacts item={item} now={now} />
                <VariantSelect
                  // Another product in the same row starts anew.
                  key={item.productId}
                  item={item}
                  canRead={oneClient}
                  onChange={(to) => update(item.key, to)}
                />
              </div>
            </div>
          )}
        </ReorderList>
      )}
      <PickProducts
        open={open}
        title="Add products"
        max={room}
        onClose={() => setOpen(false)}
        onPick={add}
      />
    </div>
  );
}
