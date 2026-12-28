import { ImageOff } from 'lucide-react';
import Image from 'next/image';
import { imageAtWidth } from '../../../lib/bio-image';
import { shownPrice } from '../../../lib/bio-items';
import { Pill } from '../../growth/growth-ui';
import { variantsOf, type ItemDraft } from './bio-draft';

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
        <Pill tone="warn">Price not confirmed: shows “See price”</Pill>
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
      <span>{clicksLabel(item.clicks)}</span>
    </span>
  );
}

export function VariantSelect({
  item,
  onChange,
}: {
  item: ItemDraft;
  onChange: (variantId: string | null) => void;
}) {
  const variants = variantsOf(item);
  if (variants.length === 0) return null;
  return (
    <select
      aria-label={`Variant of ${item.product!.title}`}
      value={item.variantId ?? ''}
      onChange={(event) => onChange(event.target.value || null)}
      className="border-border bg-surface text-foreground h-8 max-w-full rounded-md border px-2 text-xs"
    >
      <option value="">All variants</option>
      {variants.map((variant) => (
        <option key={variant.id} value={variant.id}>
          {variant.title}
        </option>
      ))}
    </select>
  );
}
