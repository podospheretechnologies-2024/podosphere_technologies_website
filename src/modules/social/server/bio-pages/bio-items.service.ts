import 'server-only';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { BIO_PRICE_REFRESH_MS } from '../../config/bio';
import { isBioImage } from '../../lib/bio-image';
import { productSnapshot } from '../../lib/bio-items';
import { chosenVariant } from '../../lib/product-card';
import { firstWords } from '../../lib/post-title';
import type { BioItemFacts, BioShopItem } from '../../types/bio';
import type { ShopProduct } from '../../types/product-post';
import { requireStore } from '../growth/product-post/product-post.service';
import { getProduct } from '../growth/shopify-products';
import { postPictures } from '../media/post-picture';
import type { ItemInput } from './bio-page.repository';
import type { SaveBioItemBody } from './bio-page.schema';

type Sold = BioItemFacts & { targetUrl: string; productId: string; variantId: string | null };
type PickedPost = Extract<SaveBioItemBody, { kind: 'post' }>;

const NO_PRODUCT = {
  imageUrl: null,
  productId: null,
  variantId: null,
  price: null,
  priceFrom: false,
  compareAtPrice: null,
  currency: null,
  available: true,
  active: true,
  priceCheckedAt: null,
} as const;

/** Only what the shop said, without the id, clicks and post of the item it stands on. */
function soldAs(item: BioShopItem, productId: string, variantId: string | null): Sold {
  const { title, imageUrl, price, priceFrom, compareAtPrice, currency } = item;
  const { available, active, priceCheckedAt, targetUrl } = item;
  return {
    productId,
    variantId,
    title,
    imageUrl,
    price,
    priceFrom,
    compareAtPrice,
    currency,
    available,
    active,
    priceCheckedAt,
    targetUrl,
  };
}

/** Reads each product once per save, and the store only when there is something to read. */
function productReader(scope: ClientScope) {
  let store: Promise<SocialShopifyStore> | undefined;
  const products = new Map<string, Promise<ShopProduct | null>>();
  return (productId: string) => {
    const known = products.get(productId);
    if (known) return known;
    const read = (store ??= requireStore(scope)).then((found) => getProduct(found, productId));
    products.set(productId, read);
    return read;
  };
}

/** The product as the shop has it. What is on the page already stays when Shopify does not answer. */
async function soldProduct(
  { productId, variantId = null }: { productId: string; variantId?: string | null },
  before: BioShopItem | undefined,
  read: (productId: string) => Promise<ShopProduct | null>,
  now: number
): Promise<Sold> {
  const same =
    before?.productId === productId && before.variantId === variantId
      ? soldAs(before, productId, variantId)
      : null;
  const checkedAt = same?.priceCheckedAt ? Date.parse(same.priceCheckedAt) : 0;
  if (same && now - checkedAt < BIO_PRICE_REFRESH_MS) return same;
  let product: ShopProduct | null;
  try {
    product = await read(productId);
  } catch (error) {
    if (same) return same;
    throw error;
  }
  if (!product) {
    if (!same) throw new HttpError(404, 'This product is no longer active in the store.');
    const priceCheckedAt = new Date(now).toISOString();
    return { ...same, active: false, priceCheckedAt };
  }
  const snapshot = productSnapshot(product, variantId, now);
  if (!same && !snapshot.active) {
    throw new HttpError(400, `${product.title} is not published in the online store.`);
  }
  if (!same && variantId && !chosenVariant(product, variantId)) {
    throw new HttpError(409, `This variant of ${product.title} no longer exists. Pick again.`);
  }
  return { ...snapshot, productId, variantId };
}

/** Title and picture of the picked posts. Only posts that are out, and only of this client. */
async function loadPosts(scope: ClientScope, groups: readonly string[]) {
  const posts = new Map<string, { title: string; postImageUrl: string | null }>();
  if (groups.length === 0) return posts;
  const rows = await prisma.socialPost.findMany({
    where: {
      ...scopeWhere(scope),
      group: { in: [...groups] },
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
    },
    select: { id: true, group: true, content: true, media: true },
    orderBy: { createdAt: 'asc' },
  });
  const pictures = await postPictures(scope.organizationId, rows, { small: true });
  for (const row of rows) {
    const url = pictures.get(row.id)?.imageUrl ?? null;
    const postImageUrl = url && isBioImage(url) ? url : null;
    // The channels of one post can have different files; the first one with a picture counts.
    if (posts.get(row.group)?.postImageUrl) continue;
    const title = firstWords(row.content) ?? 'Post';
    posts.set(row.group, { title, postImageUrl });
  }
  return posts;
}

/**
 * What the page will say about the picked products and posts. The browser only sends which ones:
 * name, picture, price and address come from the shop and from the post itself. `scope` is the
 * client of the page, not the one on screen.
 */
export async function buildItems(
  scope: ClientScope,
  picked: readonly SaveBioItemBody[],
  existing: readonly BioShopItem[],
  now = Date.now()
): Promise<ItemInput[]> {
  const beforeOf = ({ id, kind }: SaveBioItemBody) =>
    existing.find((item) => item.id === id && item.kind === kind);
  // A tile that stays is not read again: its post may be long gone from the app.
  const tileOf = (item: PickedPost) => {
    const before = beforeOf(item);
    // The title of a tile with a product is the product's; without one it is the post's again.
    const hasTitle = Boolean(item.productId) || !before?.productId;
    return before?.postGroup === item.postGroup && hasTitle ? before : undefined;
  };
  const read = productReader(scope);
  const posts = await loadPosts(
    scope,
    picked.flatMap((item) => (item.kind === 'post' && !tileOf(item) ? [item.postGroup] : []))
  );

  const items: ItemInput[] = [];
  // One after the other: Shopify counts these questions.
  for (const item of picked) {
    const before = beforeOf(item);
    const id = before?.id;
    if (item.kind === 'product') {
      const sold = await soldProduct(item, before, read, now);
      const noPost = { postGroup: null, postImageUrl: null, coverUrl: null };
      items.push({ ...sold, ...noPost, id, kind: 'PRODUCT' });
      continue;
    }
    const { postGroup, productId, variantId, url } = item;
    const post = tileOf(item) ?? posts.get(postGroup);
    if (!post) throw new HttpError(404, 'One of the picked posts is not published any more.');
    const sold = productId
      ? await soldProduct({ productId, variantId }, before, read, now)
      : { ...NO_PRODUCT, title: post.title, targetUrl: url! };
    items.push({
      ...sold,
      id,
      kind: 'POST',
      postGroup,
      postImageUrl: post.postImageUrl,
      coverUrl: item.coverUrl ?? null,
    });
  }
  return items;
}
