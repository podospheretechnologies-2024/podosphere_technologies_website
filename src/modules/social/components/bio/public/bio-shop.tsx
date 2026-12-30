import { cn } from '@/shared/lib/cn';
import { imageAtWidth, imageSrcSet } from '../../../lib/bio-image';
import type { PublicBioItem, ShownPrice } from '../../../types/bio';
import { BagIcon } from './bio-icons';
import { focusRing } from './focus-ring';

/** Where a tap goes. The real address stays on the server. */
const itemHref = (id: string) => `/bi/${id}`;

function Photo({ url, sizes, widths }: { url: string | null; sizes: string; widths: number[] }) {
  if (!url) {
    return (
      <span className="absolute inset-0 flex items-center justify-center text-[var(--bio-soft)]">
        <BagIcon className="size-8" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageAtWidth(url, widths[widths.length - 1])}
      srcSet={imageSrcSet(url, widths)}
      sizes={sizes}
      alt=""
      loading="lazy"
      decoding="async"
      className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transform-none motion-reduce:transition-none"
    />
  );
}

function PriceLine({ price }: { price: ShownPrice }) {
  if (price.state === 'ask') {
    return (
      <span className="text-sm font-medium text-[var(--bio-ink)] underline decoration-[var(--bio-soft)] underline-offset-4">
        See price
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
      <span className="text-[15px] font-semibold text-[var(--bio-ink)]">
        {price.from && <span className="font-normal">From </span>}
        {price.price}
      </span>
      {price.oldPrice && (
        <span className="text-[13px] text-[var(--bio-soft)]">
          <span className="sr-only">Old price </span>
          <s>{price.oldPrice}</s>
        </span>
      )}
    </span>
  );
}

function ProductCard({ item }: { item: PublicBioItem }) {
  const { price } = item;
  const soldOut = price?.state === 'price' && price.soldOut;
  const percent = price?.state === 'price' ? price.percent : null;
  return (
    <li className="min-w-0">
      <a
        href={itemHref(item.id)}
        target="_blank"
        rel="noopener nofollow"
        className={cn('group block rounded-[var(--bio-photo-radius)]', focusRing)}
      >
        <span className="relative block aspect-[4/5] overflow-hidden rounded-[var(--bio-photo-radius)] bg-[var(--bio-tint)]">
          <Photo
            url={item.imageUrl}
            sizes="(min-width: 520px) 160px, 46vw"
            widths={[240, 360, 540, 720]}
          />
          {soldOut ? (
            <span className="absolute inset-x-0 bottom-0 bg-[var(--bio-bg)]/90 py-2 text-center text-xs font-semibold text-[var(--bio-ink)]">
              Sold out
            </span>
          ) : (
            percent !== null && (
              <span className="absolute top-2.5 left-2.5 rounded-[min(var(--bio-photo-radius),6px)] bg-[var(--bio-label)] px-2 py-1 text-xs leading-none font-semibold text-[var(--bio-label-ink)]">
                {percent}% off
              </span>
            )
          )}
        </span>
        <span className="flex flex-col gap-1 pt-2.5">
          <span
            className={cn(
              'line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere]',
              soldOut ? 'text-[var(--bio-soft)]' : 'text-[var(--bio-ink)]'
            )}
          >
            {item.title}
          </span>
          {price && <PriceLine price={price} />}
        </span>
      </a>
    </li>
  );
}

/** What the small label on a post says. */
function tileLabel(price: ShownPrice | null): string {
  if (!price) return 'Open';
  if (price.state === 'ask') return 'See price';
  if (price.soldOut) return 'Sold out';
  return price.from ? `From ${price.price}` : price.price;
}

function PostTile({ item }: { item: PublicBioItem }) {
  return (
    <li className="min-w-0">
      <a
        href={itemHref(item.id)}
        target="_blank"
        rel="noopener nofollow"
        className={cn(
          'group relative block aspect-[4/5] overflow-hidden rounded-[min(var(--bio-photo-radius),10px)] bg-[var(--bio-tint)]',
          focusRing
        )}
      >
        <Photo
          url={item.imageUrl}
          sizes="(min-width: 520px) 160px, 31vw"
          widths={[180, 360, 540]}
        />
        <span className="sr-only">{item.title}, </span>
        <span className="absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded-[min(var(--bio-button-radius),999px)] bg-white px-2 py-1 text-xs leading-none font-semibold text-neutral-950 tabular-nums">
          {tileLabel(item.price)}
        </span>
      </a>
    </li>
  );
}

export function ShopGrid({ items }: { items: readonly PublicBioItem[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3.5 gap-y-6 @lg:grid-cols-3">
      {items.map((item) => (
        <ProductCard key={item.id} item={item} />
      ))}
    </ul>
  );
}

export function PostGrid({ items }: { items: readonly PublicBioItem[] }) {
  return (
    <ul className="grid grid-cols-3 gap-1.5">
      {items.map((item) => (
        <PostTile key={item.id} item={item} />
      ))}
    </ul>
  );
}
