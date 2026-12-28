import 'server-only';
import { createHash } from 'node:crypto';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  PINTEREST_ALT_TEXT_MAX_LENGTH,
  PINTEREST_MAX_IMAGES,
  PINTEREST_TITLE_MAX_LENGTH,
  type PinterestOptions,
} from '../../../config/channel-options';
import { baseProvider } from '../../../config/channel-traits';
import {
  PICTURE_FORMAT_INFO,
  PRODUCT_POST_LIMITS,
  takesFormat,
  type CaptionLanguage,
  type PictureFormat,
  type ProductLayout,
  type ProductLook,
} from '../../../config/product-post';
import { captionLanguageOf, channelText, type ProductLink } from '../../../lib/product-caption';
import {
  chosenVariant,
  layoutProblem,
  pictureNameProblem,
  productAlt,
  productCard,
  productFactsOf,
  productUrl,
  sameFacts,
  type ProductCard,
} from '../../../lib/product-card';
import type {
  ProductDuplicate,
  SavedProductDraft,
  SaveProductPostProblem,
  SaveProductPostResult,
  ShopProduct,
  ShopProductsResponse,
} from '../../../types/product-post';
import { resolveBrandVisuals } from '../../ai/branded-template.service';
import { brandKitService } from '../../ai/brand-kit.service';
import { mediaService } from '../../media/media.service';
import type { BrandVisuals } from '../../media/template-renderer';
import { postService } from '../../posts/post.service';
import { canReadProducts, getProduct, listProducts } from '../shopify-products';
import { assertWanted, queuePicture } from './picture-queue';
import { renderProductPicture, type ProductPicture } from './product-picture';
import { productPhoto } from './product-photo';
import type { ProductPreviewBody, SaveProductPostBody } from './product-post.schema';
import { remember } from './remember';

const ONCE_SECONDS = 24 * 60 * 60;
/** Longer than the slowest save, short enough that a crash does not block the button for a day. */
const RUNNING_SECONDS = 10 * 60;
/** Open posts of one client that are looked through for the same product. */
const OPEN_POSTS = 1000;

interface Design {
  layout: ProductLayout;
  look: ProductLook;
  coupon?: string | null;
  language: CaptionLanguage;
}

interface Item {
  product: ShopProduct;
  card: ProductCard;
  photo: string | null;
  /** Where to buy it. */
  url: string;
  /** A person's own name for the picture. */
  pictureName: string | null;
}

/** The store of the one client in this scope, or null when none is connected. */
export function findStore(scope: ClientScope): Promise<SocialShopifyStore | null> {
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Pick a client in the client switcher first.');
  return prisma.socialShopifyStore.findFirst({
    where: { organizationId: scope.organizationId, customerId },
  });
}

export async function requireStore(scope: ClientScope): Promise<SocialShopifyStore> {
  const store = await findStore(scope);
  if (!store) throw new HttpError(400, 'This client has no Shopify store connected.');
  if (!canReadProducts(store)) {
    throw new HttpError(400, 'The Shopify app of this client has no permission to read products.');
  }
  return store;
}

/** One product in the shape of a list; the list is empty when the store does not sell it any more. */
async function oneProduct(store: SocialShopifyStore, id: string) {
  const product = await getProduct(store, id);
  return { products: product ? [product] : [], nextCursor: null };
}

/** Quiet colours for a client whose brand kit has none; never the agency's. */
const NEUTRAL = '#0F172A';

/**
 * The look of this client. The shared branding falls back to the agency's logo, name and colours,
 * which must not stand on a picture of somebody else's product.
 */
export async function clientBrand(
  scope: ClientScope,
  /** Its name stands in for a missing brand name; a client without a store has one of its own. */
  store: Pick<SocialShopifyStore, 'shopName'>
): Promise<BrandVisuals> {
  const [kit, visuals] = await Promise.all([
    brandKitService.get(scope),
    resolveBrandVisuals(scope),
  ]);
  const own = (value: string) => value.trim().length > 0;
  return {
    ...visuals,
    brandName: own(kit.brand_name) ? visuals.brandName : (store.shopName ?? ''),
    logoDataUri: own(kit.logo_url) ? visuals.logoDataUri : null,
    primary: own(kit.primary_colour) ? visuals.primary : NEUTRAL,
    accent: own(kit.accent_colour)
      ? visuals.accent
      : own(kit.primary_colour)
        ? visuals.primary
        : NEUTRAL,
  };
}

const previewBrand = remember<BrandVisuals>({ size: 20, ms: 60 * 1000 });
const previewProduct = remember<ShopProduct | null>({ size: 60, ms: 60 * 1000 });

interface PickedProduct {
  productId: string;
  variantId?: string | null;
  pictureName?: string | null;
}

async function loadItem(
  store: SocialShopifyStore,
  { productId, variantId, pictureName }: PickedProduct,
  read: () => Promise<ShopProduct | null> = () => getProduct(store, productId)
): Promise<Item> {
  const product = await read();
  if (!product) throw new HttpError(404, 'This product is no longer active in the store.');
  if (!product.url) {
    throw new HttpError(400, `${product.title} is not published in the online store.`);
  }
  const variant = chosenVariant(product, variantId);
  if (variantId && !variant) {
    throw new HttpError(409, 'This variant no longer exists. Pick again.', {
      products: [product],
    } satisfies SaveProductPostProblem);
  }
  return {
    product,
    card: productCard(product, variantId),
    photo: variant?.photo ?? product.photo,
    url: productUrl(product, variantId),
    pictureName: pictureName || null,
  };
}

function assertDrawable(layout: ProductLayout, items: readonly Item[]): void {
  const problem =
    layoutProblem(
      layout,
      items.map((item) => item.card)
    ) ?? items.map(({ card, pictureName }) => pictureNameProblem(card, pictureName)).find(Boolean);
  if (problem) throw new HttpError(400, problem);
}

/** The shop says something else than the screen did, so somebody has to look again first. */
function assertAsShown(picked: SaveProductPostBody['items'], items: readonly Item[]): void {
  const products = items.map((item) => item.product);
  const changed = items.filter(
    ({ product }, index) =>
      !sameFacts(productFactsOf(product, picked[index].variantId), picked[index].shown)
  );
  if (changed.length > 0) {
    const names = changed.map(({ card }) => card.name).join(', ');
    throw new HttpError(
      409,
      `The price or the variant changed in Shopify: ${names}. The new price is loaded now. Check the pictures and the caption, then save again.`,
      { products } satisfies SaveProductPostProblem
    );
  }
  const soldOut = items.filter(({ card }, index) => card.soldOut && !picked[index].soldOutOk);
  if (soldOut.length > 0) {
    const names = soldOut.map(({ card }) => card.name).join(', ');
    throw new HttpError(
      409,
      `Sold out in the store: ${names}. Press “Use anyway” or take it out.`,
      { products } satisfies SaveProductPostProblem
    );
  }
}

function draw(
  item: Item,
  format: PictureFormat,
  design: Design,
  brand: BrandVisuals,
  preview?: { signal?: AbortSignal }
): Promise<ProductPicture> {
  const { card, pictureName } = item;
  return queuePicture(
    async () => {
      const photo = item.photo ? await productPhoto(item.photo) : null;
      assertWanted(preview?.signal);
      return renderProductPicture({ ...design, format, brand, card, pictureName, photo });
    },
    { isPreview: preview !== undefined, signal: preview?.signal }
  );
}

const numberOf = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);
/** Start of the file name; it is how an open post is recognised as one of this product. */
const filePrefix = (productId: string) => `product-${numberOf(productId)}-`;

const undoFailed = (reason: unknown) =>
  console.error('[product-post] could not undo a failed save', reason);

/** Puts a drawn picture in the client's media library, with its alt text. */
export async function storePicture(
  scope: ClientScope,
  {
    data,
    fileName,
    format,
    alt,
  }: { data: Buffer; fileName: string; format: PictureFormat; alt: string }
): Promise<string> {
  const media = await mediaService.upload({
    scope,
    fileName,
    body: new Blob([new Uint8Array(data)]).stream(),
    declaredSize: data.byteLength,
    format: format === 'story' ? 'story' : 'post',
    describe: false,
  });
  try {
    await mediaService.setAlt(scope, media.id, alt);
  } catch (error) {
    await mediaService.remove(scope, media.id).catch(undoFailed);
    throw error;
  }
  return media.id;
}

/** Draws one picture and puts it in the client's media library. */
async function makePicture(
  scope: ClientScope,
  item: Item,
  format: PictureFormat,
  design: Design,
  brand: BrandVisuals
): Promise<{ mediaId: string; alt: string; warnings: string[] }> {
  const { data, warnings } = await draw(item, format, design, brand);
  const alt = productAlt(item.card);
  const fileName = `${filePrefix(item.product.id)}${design.layout}-${format}.jpg`;
  const mediaId = await storePicture(scope, { data, fileName, format, alt });
  return { mediaId, alt, warnings };
}

/** Drafts and scheduled posts of this client that show a picture of one of these products. */
async function findDuplicates(
  scope: ClientScope,
  items: readonly Item[]
): Promise<ProductDuplicate[]> {
  const customerId = singleAssignedCustomerId(scope)!;
  const { organizationId } = scope;
  const media = await prisma.socialMedia.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      OR: items.map(({ product }) => ({
        originalName: { startsWith: filePrefix(product.id) },
      })),
    },
    select: { id: true, originalName: true },
  });
  if (media.length === 0) return [];
  const nameById = new Map(media.map((row) => [row.id, row.originalName ?? '']));
  const posts = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      state: { in: ['DRAFT', 'QUEUE'] },
    },
    select: { state: true, publishDate: true, media: true },
    orderBy: { createdAt: 'desc' },
    take: OPEN_POSTS,
  });
  return items.flatMap(({ product, card }) => {
    const post = posts.find((row) =>
      (Array.isArray(row.media) ? (row.media as { id?: string }[]) : []).some((file) =>
        nameById.get(file?.id ?? '')?.startsWith(filePrefix(product.id))
      )
    );
    if (!post) return [];
    return [
      {
        productId: product.id,
        name: card.name,
        state: post.state === 'QUEUE' ? ('queue' as const) : ('draft' as const),
        date: post.publishDate.toISOString(),
      },
    ];
  });
}

type OnceState<T> = 'running' | { input: string; value: T };

/** Saves once per request id, for a double click or a request that is sent again. A failure frees it. */
export async function once<T>(
  kind: 'product-post' | 'review-card',
  scope: ClientScope,
  { requestId, ...input }: { requestId: string },
  run: () => Promise<T>
): Promise<T> {
  const key = `social:${kind}:${scope.organizationId}:${singleAssignedCustomerId(scope)}:${requestId}`;
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const first = await redis
    .set(key, JSON.stringify('running'), 'EX', RUNNING_SECONDS, 'NX')
    .catch(() => {
      throw new HttpError(503, 'Could not check for a double click. Try again in a moment.');
    });
  if (!first) {
    const raw = await redis.get(key).catch(() => null);
    const state = raw ? (JSON.parse(raw) as OnceState<T>) : 'running';
    if (state === 'running') {
      throw new HttpError(409, 'These drafts are being saved already. Look in the Calendar soon.');
    }
    if (state.input !== fingerprint) {
      throw new HttpError(409, 'Drafts were saved already with what you sent first.');
    }
    return state.value;
  }
  try {
    const value = await run();
    const done: OnceState<T> = { input: fingerprint, value };
    await redis.set(key, JSON.stringify(done), 'EX', ONCE_SECONDS).catch(() => undefined);
    return value;
  } catch (error) {
    await redis.del(key).catch(() => undefined);
    throw error;
  }
}

export type Channel = { id: string; name: string; providerIdentifier: string };

/** The picked channels per format, each of this client and able to take the format. */
export async function loadChannels(
  scope: ClientScope,
  picked: SaveProductPostBody['channels']
): Promise<Record<PictureFormat, Channel[]>> {
  const rows: Channel[] = await prisma.socialIntegration.findMany({
    where: {
      id: { in: [...new Set([...picked.feed, ...picked.story, ...picked.pin])] },
      organizationId: scope.organizationId,
      customerId: singleAssignedCustomerId(scope)!,
      deletedAt: null,
      inBetweenSteps: false,
    },
    select: { id: true, name: true, providerIdentifier: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const of = (format: PictureFormat) =>
    [...new Set(picked[format])].map((id) => {
      const channel = byId.get(id);
      if (!channel) throw new HttpError(404, 'One of the selected channels no longer exists');
      if (!takesFormat(channel.providerIdentifier, format)) {
        const what = PICTURE_FORMAT_INFO[format].label.toLowerCase();
        throw new HttpError(400, `${channel.name} cannot take a ${what} picture`);
      }
      return channel;
    });
  return { feed: of('feed'), story: of('story'), pin: of('pin') };
}

interface PlannedGroup {
  format: PictureFormat;
  channels: Channel[];
  items: Item[];
  text: string;
}

/**
 * What becomes one post. The composer shows one text for all channels of a post, so Instagram, which
 * says "Link in bio" instead of the link, is a post of its own. A story can hold one picture.
 */
function planGroups(
  body: SaveProductPostBody,
  items: Item[],
  channels: Record<PictureFormat, Channel[]>
): PlannedGroup[] {
  const links = (of: readonly Item[]): ProductLink[] =>
    of.map(({ card, url }) => ({ name: card.name, url }));
  const text = (of: readonly Item[], kind: 'link' | 'bio') =>
    channelText(body.caption, links(of), body.language, kind);
  const isInstagram = ({ providerIdentifier }: Channel) =>
    baseProvider(providerIdentifier) === 'instagram';
  const pins = items.slice(0, PINTEREST_MAX_IMAGES);
  return [
    {
      format: 'feed' as const,
      channels: channels.feed.filter(isInstagram),
      items,
      text: text(items, 'bio'),
    },
    {
      format: 'feed' as const,
      channels: channels.feed.filter((channel) => !isInstagram(channel)),
      items,
      text: text(items, 'link'),
    },
    ...items.slice(0, PRODUCT_POST_LIMITS.stories).map((item) => ({
      format: 'story' as const,
      channels: channels.story,
      items: [item],
      // Nobody sees the text of a story; in the Calendar it tells which product it is.
      text: productAlt(item.card),
    })),
    { format: 'pin' as const, channels: channels.pin, items: pins, text: text(pins, 'link') },
  ].filter((group) => group.channels.length > 0);
}

export const cutTo = (text: string, length: number) => [...text].slice(0, length).join('').trim();

function pinOptions(items: readonly Item[], alts: readonly string[]): PinterestOptions {
  return {
    title: cutTo(items[0].card.name, PINTEREST_TITLE_MAX_LENGTH),
    link: items[0].url,
    altText: cutTo(alts.join('; '), PINTEREST_ALT_TEXT_MAX_LENGTH),
    ...(items.length > 1 ? { carousel: true } : {}),
  };
}

function saveNotes(items: readonly Item[], channels: Record<PictureFormat, Channel[]>): string[] {
  const { stories } = PRODUCT_POST_LIMITS;
  return [
    channels.story.length > 0 && items.length > stories
      ? `Only the first ${stories} products got a story.`
      : null,
    channels.pin.length > 0 && items.length > PINTEREST_MAX_IMAGES
      ? `The pin shows the first ${PINTEREST_MAX_IMAGES} products.`
      : null,
  ].filter((note) => note !== null);
}

/** One draft post. Without a date it gets the next free time of its channels. */
export async function saveDraft(
  scope: ClientScope,
  {
    format,
    channels,
    text,
    mediaIds,
    date: wanted,
    pin,
    before,
  }: {
    format: PictureFormat;
    channels: readonly Channel[];
    text: string;
    mediaIds: string[];
    date?: string | null;
    pin: PinterestOptions;
    /** Drafts of the same save, whose times are taken. */
    before: readonly SavedProductDraft[];
  }
): Promise<SavedProductDraft> {
  const ids = channels.map((channel) => channel.id);
  const date =
    wanted ??
    (
      await postService.nextFreeSlot(
        scope.organizationId,
        ids,
        before.map((draft) => new Date(draft.date))
      )
    ).toISOString();
  // Always a draft: the usual rules, the client's approval too, decide when it may go out.
  const { group } = await postService.create(
    scope,
    {
      type: 'draft',
      date,
      tagIds: [],
      posts: ids.map((integrationId) => ({
        integrationId,
        values: [{ content: text, mediaIds, delay: 0 }],
        ...(format === 'pin' ? { options: { pinterest: pin } } : {}),
      })),
    },
    'WEB'
  );
  return {
    group,
    format,
    channels: channels.map((channel) => channel.name),
    pictures: mediaIds.length,
    date,
  };
}

/** Takes back what a failed save made. */
export async function undoDrafts(
  scope: ClientScope,
  drafts: readonly SavedProductDraft[],
  mediaIds: readonly string[]
): Promise<void> {
  for (const { group } of drafts) await postService.remove(scope, group).catch(undoFailed);
  for (const id of mediaIds) await mediaService.remove(scope, id).catch(undoFailed);
}

async function save(scope: ClientScope, body: SaveProductPostBody): Promise<SaveProductPostResult> {
  if (body.date && Date.parse(body.date) < Date.now()) {
    throw new HttpError(400, 'Pick a date and time in the future');
  }
  const [store, channels] = await Promise.all([
    requireStore(scope),
    loadChannels(scope, body.channels),
  ]);
  // One after the other: Shopify counts these questions, and there are at most ten.
  const items: Item[] = [];
  for (const picked of body.items) items.push(await loadItem(store, picked));
  assertAsShown(body.items, items);
  assertDrawable(body.layout, items);
  if (!body.duplicatesOk) {
    const duplicates = await findDuplicates(scope, items);
    if (duplicates.length > 0) {
      throw new HttpError(409, 'There is an open post with this product already.', {
        duplicates,
      } satisfies SaveProductPostProblem);
    }
  }

  const brand = await clientBrand(scope, store);
  const groups = planGroups(body, items, channels);
  const warnings = new Set<string>();
  const made = new Map<string, { mediaId: string; alt: string }>();
  const drafts: SavedProductDraft[] = [];
  try {
    for (const { format, channels: targets, items: shown, text } of groups) {
      const pictures: { mediaId: string; alt: string }[] = [];
      for (const item of shown) {
        const key = `${format} ${item.product.id}`;
        let picture = made.get(key);
        if (!picture) {
          const { warnings: found, ...drawn } = await makePicture(scope, item, format, body, brand);
          found.forEach((warning) =>
            warnings.add(items.length > 1 ? `${item.card.name}: ${warning}` : warning)
          );
          picture = drawn;
          made.set(key, picture);
        }
        pictures.push(picture);
      }
      drafts.push(
        await saveDraft(scope, {
          format,
          channels: targets,
          text,
          mediaIds: pictures.map((picture) => picture.mediaId),
          date: body.date,
          pin: pinOptions(
            shown,
            pictures.map((picture) => picture.alt)
          ),
          before: drafts,
        })
      );
    }
  } catch (error) {
    // All or nothing, or a second try would leave some of them twice.
    await undoDrafts(
      scope,
      drafts,
      [...made.values()].map(({ mediaId }) => mediaId)
    );
    throw error;
  }
  return { drafts, warnings: [...warnings, ...saveNotes(items, channels)] };
}

export const productPostService = {
  async products(
    scope: ClientScope,
    query: { q?: string; cursor?: string; id?: string }
  ): Promise<ShopProductsResponse> {
    const store = await findStore(scope);
    if (!store) return { state: 'no-store' };
    if (!canReadProducts(store)) return { state: 'no-permission' };
    const [page, kit] = await Promise.all([
      query.id ? oneProduct(store, query.id) : listProducts(store, query),
      brandKitService.get(scope),
    ]);
    return {
      state: 'ok',
      ...page,
      language: captionLanguageOf(kit.languages),
      brandReady: Boolean(kit.logo_url.trim() && kit.primary_colour.trim()),
    };
  },

  /** One picture to look at. Nothing is saved, and nothing is drawn once `signal` is cancelled. */
  async preview(
    scope: ClientScope,
    body: ProductPreviewBody,
    signal?: AbortSignal
  ): Promise<ProductPicture> {
    const store = await requireStore(scope);
    assertWanted(signal);
    // With what the screen shows in the key, a price that changed is read again.
    const key = [store.id, body.productId, JSON.stringify(body.shown)].join(' ');
    const item = await loadItem(store, body, () =>
      previewProduct(key, () => getProduct(store, body.productId))
    );
    assertDrawable(body.layout, [item]);
    const brand = await previewBrand(store.id, () => clientBrand(scope, store));
    return draw(item, body.format, body, brand, { signal });
  },

  /**
   * Makes the pictures of one product and puts them in the client's media library, for other code
   * that writes its own post around them. The caller checks the right to draft.
   */
  async makePictures(
    scope: ClientScope,
    input: {
      productId: string;
      variantId?: string | null;
      /** Needed when the picture font cannot write the product's own name. */
      pictureName?: string | null;
      layout: ProductLayout;
      look: ProductLook;
      formats: readonly PictureFormat[];
      coupon?: string | null;
      /** Of the words on the picture; the brand kit's language when left out. */
      language?: CaptionLanguage;
    }
  ): Promise<{ format: PictureFormat; mediaId: string; alt: string }[]> {
    const store = await requireStore(scope);
    const item = await loadItem(store, input);
    assertDrawable(input.layout, [item]);
    const [brand, language] = await Promise.all([
      clientBrand(scope, store),
      input.language ?? brandKitService.get(scope).then((kit) => captionLanguageOf(kit.languages)),
    ]);
    const { layout, look, coupon } = input;
    const pictures: { format: PictureFormat; mediaId: string; alt: string }[] = [];
    for (const format of new Set(input.formats)) {
      const design = { layout, look, coupon, language };
      const { mediaId, alt } = await makePicture(scope, item, format, design, brand);
      pictures.push({ format, mediaId, alt });
    }
    return pictures;
  },

  /** Drafts only: nothing here is scheduled, published or sent to the client. */
  saveDrafts(scope: ClientScope, body: SaveProductPostBody): Promise<SaveProductPostResult> {
    return once('product-post', scope, body, () => save(scope, body));
  },
};
