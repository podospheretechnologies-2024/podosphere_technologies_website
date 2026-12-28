'use client';

import Link from 'next/link';
import { Input } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  CAPTION_LANGUAGE_LABELS,
  CAPTION_LANGUAGES,
  COUPON_PATTERN,
  PICTURE_FORMATS,
  PRODUCT_LAYOUT_LABELS,
  PRODUCT_LAYOUTS,
  PRODUCT_LOOK_LABELS,
  PRODUCT_LOOKS,
  type CaptionLanguage,
  type ProductLayout,
  type ProductLook,
} from '../../../config/product-post';
import {
  formatPrice,
  layoutProblem,
  productCard,
  type ProductCard,
} from '../../../lib/product-card';
import type { ShopProduct } from '../../../types/product-post';
import { selectClass } from '../growth-ui';
import { PicturePreview } from './picture-preview';
import { ProductThumb } from './product-picker';

export interface Design {
  layout: ProductLayout;
  look: ProductLook;
  language: CaptionLanguage;
  /** As it is typed; see `couponOf`. */
  coupon: string;
}

/** The typed code when it can go on the picture, else null. */
export function couponOf(typed: string): string | null {
  const code = typed.trim();
  return COUPON_PATTERN.test(code) ? code : null;
}

function VariantSelect({
  product,
  value,
  onChange,
}: {
  product: ShopProduct;
  value: string | null;
  onChange: (variantId: string | null) => void;
}) {
  const all = productCard(product);
  return (
    <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
      Price of
      <select
        className={cn(selectClass, 'w-full min-w-0')}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">
          All variants{all.price ? ` (${all.from ? 'from ' : ''}${all.price})` : ''}
        </option>
        {product.variants.map((variant) => (
          <option key={variant.id} value={variant.id}>
            {variant.title}: {formatPrice(variant.price, product.currency)}
            {variant.available ? '' : ', sold out'}
          </option>
        ))}
      </select>
      {product.variants.some((variant) => variant.id === value && !variant.available) && (
        <span className="text-warning">This variant is sold out in the store.</span>
      )}
    </label>
  );
}

/** Step 2: how the pictures look, with a live preview of the product that is shown. */
export function DesignStep({
  products,
  cards,
  variants,
  onVariant,
  design,
  onDesign,
  shownId,
  onShow,
  brandReady,
}: {
  products: readonly ShopProduct[];
  cards: readonly ProductCard[];
  /** Chosen variant by product. */
  variants: Readonly<Record<string, string | null>>;
  onVariant: (productId: string, variantId: string | null) => void;
  design: Design;
  onDesign: (change: Partial<Design>) => void;
  shownId: string;
  onShow: (productId: string) => void;
  brandReady: boolean;
}) {
  const shown = products.find(({ id }) => id === shownId) ?? products[0];
  const coupon = couponOf(design.coupon);
  const blocked = PRODUCT_LAYOUTS.flatMap((layout) => {
    const problem = layoutProblem(layout, cards);
    return problem ? [{ layout, problem }] : [];
  });
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Layout</span>
          <div role="radiogroup" aria-label="Layout" className="grid grid-cols-2 gap-2">
            {PRODUCT_LAYOUTS.map((layout) => (
              <button
                key={layout}
                type="button"
                role="radio"
                aria-checked={design.layout === layout}
                disabled={blocked.some((entry) => entry.layout === layout)}
                onClick={() => onDesign({ layout })}
                className={cn(
                  'rounded-lg border px-3 py-2 text-left text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                  design.layout === layout
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border hover:bg-surface-muted'
                )}
              >
                {PRODUCT_LAYOUT_LABELS[layout]}
              </button>
            ))}
          </div>
          {blocked.map(({ layout, problem }) => (
            <p key={layout} className="text-muted-foreground text-xs">
              {PRODUCT_LAYOUT_LABELS[layout]}: {problem}
            </p>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Look</span>
          <SegmentedControl
            label="Look"
            options={PRODUCT_LOOKS.map((value) => ({ value, label: PRODUCT_LOOK_LABELS[value] }))}
            value={design.look}
            onChange={(look) => onDesign({ look })}
          />
          {!brandReady && (
            <p className="text-warning text-xs">
              The brand kit has no logo or colours yet.{' '}
              <Link href="/dashboard/social/ai" className="underline">
                Add them
              </Link>{' '}
              and they show up here.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Language</span>
          <SegmentedControl
            label="Language"
            options={CAPTION_LANGUAGES.map((value) => ({
              value,
              label: CAPTION_LANGUAGE_LABELS[value],
            }))}
            value={design.language}
            onChange={(language) => onDesign({ language })}
          />
        </div>
        <label className="text-muted-foreground flex flex-col gap-1 text-xs">
          Discount code (optional)
          <Input
            value={design.coupon}
            maxLength={20}
            autoCapitalize="characters"
            placeholder="SAVE10"
            onChange={(event) => onDesign({ coupon: event.target.value })}
          />
          {design.coupon.trim() && !coupon ? (
            <span className="text-danger">3 to 20 letters and numbers, without spaces.</span>
          ) : (
            <span>Use a code that works in the shop. It is not checked here.</span>
          )}
        </label>
        {shown.variants.length > 1 && (
          <VariantSelect
            product={shown}
            value={variants[shown.id] ?? null}
            onChange={(variantId) => onVariant(shown.id, variantId)}
          />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {products.length > 1 && (
          <div
            role="group"
            aria-label="Product in the preview"
            className="flex gap-2 overflow-x-auto p-0.5"
          >
            {products.map((product, index) => (
              <button
                key={product.id}
                type="button"
                aria-pressed={product.id === shown.id}
                aria-label={`Show ${product.title}`}
                onClick={() => onShow(product.id)}
                className={cn(
                  'relative shrink-0 overflow-hidden rounded-lg border-2',
                  product.id === shown.id ? 'border-primary' : 'border-transparent opacity-70'
                )}
              >
                <ProductThumb product={product} className="size-14" />
                <span className="bg-primary text-primary-foreground absolute right-0 bottom-0 rounded-tl px-1 text-[10px] font-semibold">
                  {index + 1}
                </span>
              </button>
            ))}
          </div>
        )}
        {/* Widths that give the three shapes about the same height. */}
        <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[1.42fr_1fr_1.19fr]">
          {PICTURE_FORMATS.map((format) => (
            <div
              key={format}
              className={cn('min-w-0', format === 'feed' && 'col-span-2 sm:col-span-1')}
            >
              <PicturePreview
                format={format}
                name={shown.title}
                request={{
                  productId: shown.id,
                  variantId: variants[shown.id] ?? null,
                  layout: design.layout,
                  look: design.look,
                  language: design.language,
                  coupon,
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
