'use client';

import { ImageOff, Search } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { PRODUCT_POST_LIMITS } from '../../../config/product-post';
import { productCard } from '../../../lib/product-card';
import type { ShopProduct } from '../../../types/product-post';
import { Empty, ErrorLine } from '../growth-ui';
import type { ShopProducts } from './use-shop-products';

const SHOPIFY_PHOTOS = 'https://cdn.shopify.com/';
const THUMB_WIDTH = 480;

/** A small copy, which Shopify's own image server makes. */
function thumbUrl(photo: string): string {
  if (!photo.startsWith(SHOPIFY_PHOTOS)) return photo;
  return `${photo}${photo.includes('?') ? '&' : '?'}width=${THUMB_WIDTH}`;
}

export function ProductThumb({ product, className }: { product: ShopProduct; className?: string }) {
  return (
    <span
      className={cn(
        'bg-surface-muted text-muted-foreground relative flex items-center justify-center overflow-hidden',
        className
      )}
    >
      {product.photo ? (
        <Image
          src={thumbUrl(product.photo)}
          alt=""
          fill
          unoptimized
          sizes={`${THUMB_WIDTH}px`}
          className="object-cover"
        />
      ) : (
        <ImageOff aria-hidden className="size-5" />
      )}
    </span>
  );
}

function Tile({
  product,
  position,
  isFull,
  onToggle,
}: {
  product: ShopProduct;
  /** Place in the carousel, from 1; 0 when it is not picked. */
  position: number;
  isFull: boolean;
  onToggle: () => void;
}) {
  const card = productCard(product);
  const isPicked = position > 0;
  const notOnline = !product.url;
  const soldOut = card.soldOut && !isPicked && !notOnline;
  const note = notOnline ? 'Not in the online store' : card.soldOut ? 'Sold out' : null;
  return (
    <li
      className={cn(
        'bg-surface relative flex min-w-0 flex-col overflow-hidden rounded-xl border transition',
        isPicked ? 'border-primary ring-primary ring-1' : 'border-border',
        notOnline && 'opacity-60'
      )}
    >
      <button
        type="button"
        aria-pressed={isPicked}
        disabled={notOnline || soldOut || (isFull && !isPicked)}
        onClick={onToggle}
        className="flex flex-1 flex-col text-left disabled:cursor-not-allowed"
      >
        <ProductThumb product={product} className="aspect-square w-full" />
        <span className="flex flex-col gap-0.5 p-2.5">
          <span className="line-clamp-2 text-sm leading-snug font-medium">{card.name}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {card.price ? `${card.from ? 'From ' : ''}${card.price}` : 'No price'}
            {card.oldPrice && <s className="ml-1.5">{card.oldPrice}</s>}
          </span>
          {note && <span className="text-warning text-xs font-medium">{note}</span>}
        </span>
      </button>
      {isPicked && (
        <span
          aria-hidden
          className="bg-primary text-primary-foreground absolute top-2 right-2 flex size-6 items-center justify-center rounded-full text-xs font-semibold"
        >
          {position}
        </span>
      )}
      {soldOut && (
        <div className="px-2.5 pb-2.5">
          <Button size="sm" variant="secondary" disabled={isFull} onClick={onToggle}>
            Use anyway
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * Search and tick products of the client's shop, in the order they are picked. Only shows and
 * reports; what is picked lives with the page that uses it.
 */
export function ProductPicker({
  shop,
  search,
  onSearch,
  picked,
  onChange,
  max = PRODUCT_POST_LIMITS.products,
  orderHint = 'The numbers are the order in the carousel.',
}: {
  shop: ShopProducts;
  search: string;
  onSearch: (search: string) => void;
  picked: readonly ShopProduct[];
  onChange: (picked: ShopProduct[]) => void;
  max?: number;
  /** What the numbers on the picked products mean; empty when only one can be picked. */
  orderHint?: string;
}) {
  if (shop.state === 'no-store') {
    return (
      <Empty>
        This client has no Shopify store connected.{' '}
        <Link href="/dashboard/social/growth?tab=settings" className="text-primary underline">
          Connect it in Setup
        </Link>
        .
      </Empty>
    );
  }
  if (shop.state === 'no-permission') {
    return (
      <Empty>
        The Shopify app of this client may not read products yet (permission read_products). Add it
        and connect again in{' '}
        <Link href="/dashboard/social/growth?tab=settings" className="text-primary underline">
          Setup
        </Link>
        .
      </Empty>
    );
  }

  const isFull = picked.length >= max;
  const toggle = (product: ShopProduct) =>
    onChange(
      picked.some(({ id }) => id === product.id)
        ? picked.filter(({ id }) => id !== product.id)
        : [...picked, product]
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4"
        />
        <Input
          type="search"
          aria-label="Search products"
          placeholder="Search products"
          maxLength={PRODUCT_POST_LIMITS.search}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className="pl-9"
        />
      </div>
      {shop.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <ErrorLine error={shop.error} />
          <Button size="sm" variant="secondary" onClick={shop.retry}>
            Try again
          </Button>
        </div>
      )}
      {shop.products.length > 0 && (
        <ul
          aria-label="Products"
          className="grid max-h-[34rem] auto-rows-max grid-cols-2 gap-3 overflow-y-auto p-0.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
        >
          {shop.products.map((product) => (
            <Tile
              key={product.id}
              product={product}
              position={picked.findIndex(({ id }) => id === product.id) + 1}
              isFull={isFull}
              onToggle={() => toggle(product)}
            />
          ))}
        </ul>
      )}
      {shop.products.length === 0 && !shop.error && (
        <Empty>
          {shop.isLoading
            ? 'Reading the products from Shopify…'
            : search
              ? 'No active product matches this search.'
              : 'This store has no active products.'}
        </Empty>
      )}
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>
          {picked.length} of {max} picked. {orderHint}
        </span>
        <span className="flex gap-2">
          {picked.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => onChange([])}>
              Clear
            </Button>
          )}
          {shop.hasMore && (
            <Button size="sm" variant="secondary" disabled={shop.isLoading} onClick={shop.loadMore}>
              {shop.isLoading ? 'Loading…' : 'Show more'}
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}
