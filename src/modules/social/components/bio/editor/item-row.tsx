import { ImageOff } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { fetcher } from '@/shared/lib/fetcher';
import { PRODUCT_POST_PATH } from '../../../config/product-post';
import { imageAtWidth } from '../../../lib/bio-image';
import { pictureOf, shownPrice } from '../../../lib/bio-items';
import type { ShopProductsResponse } from '../../../types/product-post';
import { GROWTH_API } from '../../growth/growth-api';
import { Pill } from '../../growth/growth-ui';
import { withProduct, type ItemDraft } from './bio-draft';

/** `on`: shows the whole picture on this colour, for a logo. */
export function ItemThumb({ url, on }: { url: string | null; on?: string }) {
  return (
    <span
      className="bg-surface-muted text-muted-foreground relative flex aspect-[4/5] w-11 shrink-0 items-center justify-center overflow-hidden rounded-md"
      style={{ backgroundColor: on }}
    >
      {url ? (
        <Image
          src={imageAtWidth(url, 160)}
          alt=""
          fill
          unoptimized
          sizes="44px"
          className={on ? 'object-contain p-0.5' : 'object-cover'}
        />
      ) : (
        <ImageOff aria-hidden className="size-4" />
      )}
    </span>
  );
}

export const clicksLabel = (clicks: number) => `${clicks} click${clicks === 1 ? '' : 's'}`;

/** Price and clicks of a product, and why visitors do not see it as somebody may expect. */
export function ItemFacts({ item, now }: { item: ItemDraft; now: number }) {
  const price = shownPrice(item, now);
  return (
    <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums">
      {!item.active ? (
        <Pill tone="bad">Hidden: not in the store any more</Pill>
      ) : price.state === 'ask' ? (
        <Pill tone="warn">Price not confirmed, checked again on the next visit</Pill>
      ) : (
        <>
          <span>
            {price.from && 'From '}
            {price.price}
            {price.oldPrice && <s className="ml-1.5">{price.oldPrice}</s>}
          </span>
          {price.soldOut && <Pill tone="warn">Sold out</Pill>}
        </>
      )}
      {item.kind === 'product' && !pictureOf(item) && <Pill tone="warn">No photo</Pill>}
      <span>{clicksLabel(item.clicks)}</span>
    </span>
  );
}

/** Chooses the variant. A saved item first reads from the shop which ones there are. */
export function VariantSelect({
  item,
  canRead,
  onChange,
}: {
  item: ItemDraft;
  /** One client is on screen, so there is one shop to ask. */
  canRead: boolean;
  onChange: (change: (item: ItemDraft) => ItemDraft) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { product, productId, variantId } = item;
  if (!productId) return null;

  async function read() {
    setError(null);
    setBusy(true);
    try {
      const query = new URLSearchParams({ id: productId! });
      const url = `${GROWTH_API}${PRODUCT_POST_PATH}/products?${query}`;
      const answer = await fetcher<ShopProductsResponse>(url);
      const found = answer.state === 'ok' ? answer.products[0] : undefined;
      if (!found) return setError('The store does not sell this product any more.');
      // Somebody may have chosen another product meanwhile.
      onChange((entry) => (entry.productId === found.id ? { ...entry, product: found } : entry));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not ask the store.');
    } finally {
      setBusy(false);
    }
  }

  if (!product) {
    return (
      <>
        <Button size="sm" variant="secondary" disabled={busy || !canRead} onClick={read}>
          {busy ? 'Asking the store…' : 'Change variant'}
        </Button>
        {error && (
          <span role="alert" className="text-danger text-xs">
            {error}
          </span>
        )}
      </>
    );
  }
  if (product.variants.length < 2) {
    return <span className="text-muted-foreground text-xs">Only one variant</span>;
  }
  return (
    <select
      aria-label={`Variant of ${product.title}`}
      value={variantId ?? ''}
      onChange={(event) => {
        const chosen = event.target.value || null;
        onChange((entry) => withProduct(entry, product, chosen, Date.now()));
      }}
      className="border-border bg-surface text-foreground h-8 max-w-full rounded-md border px-2 text-xs"
    >
      <option value="">All variants</option>
      {product.variants.map((variant) => (
        <option key={variant.id} value={variant.id}>
          {variant.title}
        </option>
      ))}
    </select>
  );
}
