'use client';

import Link from 'next/link';
import { Input } from '@/shared/components/ui/input';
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
  PRODUCT_POST_LIMITS,
  type CaptionLanguage,
  type ProductLayout,
  type ProductLook,
} from '../../../config/product-post';
import {
  formatPrice,
  layoutProblem,
  pictureNameProblem,
  productCard,
  productFactsOf,
  type ProductCard,
} from '../../../lib/product-card';
import type { ShopProduct } from '../../../types/product-post';
import { selectClass } from '../growth-ui';
import { PicturePreview } from './picture-preview';
import { ProductThumb } from './product-picker';
import type { PreviewRequest } from './use-picture-preview';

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

/** Buttons of which one is on. */
export function Choices<T extends string>({
  label,
  options,
  labels,
  value,
  onChange,
  blocked = [],
  tiles = false,
}: {
  label: string;
  options: readonly T[];
  labels: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  blocked?: readonly T[];
  tiles?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={tiles ? 'grid grid-cols-2 gap-2' : 'flex flex-wrap gap-1'}
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          disabled={blocked.includes(option)}
          onClick={() => onChange(option)}
          className={cn(
            'rounded-lg text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
            tiles ? 'border px-3 py-2 text-left' : 'px-3 py-1.5',
            tiles && value === option && 'border-primary bg-primary/10 text-primary',
            tiles && value !== option && 'border-border hover:bg-surface-muted',
            !tiles && value === option && 'bg-primary text-primary-foreground',
            !tiles &&
              value !== option &&
              'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
          )}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  );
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
  pictureNames,
  onPictureName,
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
  /** Own name for the picture by product, as it is typed. */
  pictureNames: Readonly<Record<string, string>>;
  onPictureName: (productId: string, name: string) => void;
  design: Design;
  onDesign: (change: Partial<Design>) => void;
  shownId: string;
  onShow: (productId: string) => void;
  brandReady: boolean;
}) {
  const shown = products.find(({ id }) => id === shownId) ?? products[0];
  const variantId = variants[shown.id] ?? null;
  const pictureName = pictureNames[shown.id] ?? '';
  const nameProblems = products.map(({ id }, index) =>
    pictureNameProblem(cards[index], pictureNames[id])
  );
  const nameProblem = nameProblems[products.indexOf(shown)];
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
          <Choices
            label="Layout"
            tiles
            options={PRODUCT_LAYOUTS}
            labels={PRODUCT_LAYOUT_LABELS}
            value={design.layout}
            onChange={(layout) => onDesign({ layout })}
            blocked={blocked.map(({ layout }) => layout)}
          />
          {blocked.map(({ layout, problem }) => (
            <p key={layout} className="text-muted-foreground text-xs">
              {PRODUCT_LAYOUT_LABELS[layout]}: {problem}
            </p>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">Look</span>
          <Choices
            label="Look"
            options={PRODUCT_LOOKS}
            labels={PRODUCT_LOOK_LABELS}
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
          <Choices
            label="Language"
            options={CAPTION_LANGUAGES}
            labels={CAPTION_LANGUAGE_LABELS}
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
            value={variantId}
            onChange={(chosen) => onVariant(shown.id, chosen)}
          />
        )}
        <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
          Name on the picture{nameProblem ? '' : ' (optional)'}
          <Input
            value={pictureName}
            maxLength={PRODUCT_POST_LIMITS.pictureName}
            placeholder={cards[products.indexOf(shown)].product}
            aria-invalid={nameProblem !== null}
            onChange={(event) => onPictureName(shown.id, event.target.value)}
          />
          {nameProblem ? (
            <span className="text-danger break-words">{nameProblem}</span>
          ) : (
            <span>A shorter one, for example. The caption keeps the real name.</span>
          )}
        </label>
        {products.map(
          (product, index) =>
            nameProblems[index] &&
            product !== shown && (
              <p key={product.id} className="text-danger text-xs break-words">
                {product.title} needs a name for the picture too.{' '}
                <button type="button" className="underline" onClick={() => onShow(product.id)}>
                  Write it
                </button>
              </p>
            )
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
                  product.id === shown.id ? 'border-primary' : 'border-border opacity-80'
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
        {nameProblem ? (
          <p className="border-border text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
            The preview comes when the picture has a name that can be written.
          </p>
        ) : (
          // Widths that give the three shapes about the same height.
          <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[1.42fr_1fr_1.19fr]">
            {PICTURE_FORMATS.map((format) => (
              <div
                key={format}
                className={cn('min-w-0', format === 'feed' && 'col-span-2 sm:col-span-1')}
              >
                <PicturePreview
                  format={format}
                  name={shown.title}
                  request={
                    {
                      productId: shown.id,
                      variantId,
                      pictureName: pictureName.trim() || null,
                      shown: productFactsOf(shown, variantId),
                      layout: design.layout,
                      look: design.look,
                      language: design.language,
                      coupon,
                    } satisfies PreviewRequest
                  }
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
