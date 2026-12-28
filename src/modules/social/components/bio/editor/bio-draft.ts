import type { BioBlock, BioItemKind } from '../../../config/bio';
import { isBioImage } from '../../../lib/bio-image';
import { blockOrder } from '../../../lib/bio-look';
import { productSnapshot, publicItems } from '../../../lib/bio-items';
import { firstWords } from '../../../lib/post-title';
import type {
  BioItemFacts,
  BioLook,
  BioPageItem,
  PublicBioPage,
  SaveBioItemInput,
  SaveBioPageInput,
} from '../../../types/bio';
import type { PostListItem } from '../../../types/post';
import type { ShopProduct } from '../../../types/product-post';

export interface LinkDraft {
  key: string;
  id?: string;
  label: string;
  url: string;
  clicks: number;
}

/** What the card will look like. The server reads all of it again when the page is saved. */
export interface ItemDraft extends BioItemFacts {
  key: string;
  id?: string;
  kind: BioItemKind;
  productId: string | null;
  variantId: string | null;
  postGroup: string | null;
  /** First words of the post itself, for when it has no product; empty for a product. */
  postTitle: string;
  postImageUrl: string | null;
  coverUrl: string | null;
  /** Where a post without a product goes, as it is typed. */
  url: string;
  clicks: number;
  /** Known for a product that was picked just now, and once somebody wants another variant. */
  product: ShopProduct | null;
}

export interface BioDraft {
  id?: string;
  title: string;
  slug: string;
  headline: string;
  avatarUrl: string;
  theme: string;
  published: boolean;
  noindex: boolean;
  links: LinkDraft[];
  /** Kept while the page uses a plain theme, so trying one does not lose the colours. */
  look: BioLook;
  ownLook: boolean;
  layout: BioBlock[];
  items: ItemDraft[];
}

export const START_LOOK: BioLook = {
  background: '#FFFFFF',
  button: '#111111',
  buttonStyle: 'rounded',
  font: 'geist',
  logoUrl: null,
  coverUrl: null,
  socials: [],
};

export function emptyDraft(): BioDraft {
  return {
    title: '',
    slug: '',
    headline: '',
    avatarUrl: '',
    theme: 'light',
    published: false,
    noindex: true,
    links: [],
    look: START_LOOK,
    ownLook: false,
    layout: blockOrder(null),
    items: [],
  };
}

export function toDraft(page: BioPageItem): BioDraft {
  return {
    id: page.id,
    title: page.title,
    slug: page.slug,
    headline: page.headline ?? '',
    avatarUrl: page.avatarUrl ?? '',
    theme: page.theme,
    published: page.published,
    noindex: page.noindex,
    links: page.links.map((link) => ({ ...link, key: link.id })),
    look: page.look ?? START_LOOK,
    ownLook: page.look !== null,
    layout: page.layout,
    items: page.items.map(({ targetUrl, ...item }) => ({
      ...item,
      key: item.id,
      postTitle: item.kind === 'post' ? item.title : '',
      url: item.kind === 'post' && !item.productId ? targetUrl : '',
      product: null,
    })),
  };
}

const filledLinks = (draft: BioDraft) =>
  draft.links.filter((link) => link.label.trim() || link.url.trim());

const filledLook = (look: BioLook): BioLook => ({
  ...look,
  socials: look.socials.filter(({ url }) => url.trim()),
});

function itemInput(item: ItemDraft): SaveBioItemInput {
  const { id, productId, variantId, coverUrl } = item;
  return item.kind === 'product'
    ? { kind: 'product', id, productId: productId!, variantId }
    : {
        kind: 'post',
        id,
        postGroup: item.postGroup!,
        productId,
        variantId,
        url: productId ? null : item.url.trim(),
        coverUrl,
      };
}

export function toInput(draft: BioDraft): SaveBioPageInput {
  return {
    slug: draft.slug.trim() || undefined,
    title: draft.title,
    headline: draft.headline.trim() || null,
    avatarUrl: draft.avatarUrl.trim() || null,
    theme: draft.theme,
    published: draft.published,
    noindex: draft.noindex,
    links: filledLinks(draft).map(({ id, label, url }) => ({ id, label, url })),
    look: draft.ownLook ? filledLook(draft.look) : null,
    layout: draft.layout,
    items: draft.items.map(itemInput),
  };
}

/** Whether saving would change anything. */
export function hasChanges(draft: BioDraft, saved: BioDraft): boolean {
  return JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(saved));
}

/** Why the page cannot be saved yet; null when it can. */
export function saveProblem(draft: BioDraft): string | null {
  if (!draft.title.trim()) return 'Write a title first.';
  const open = draft.items.filter(
    (item) => item.kind === 'post' && !item.productId && !item.url.trim()
  ).length;
  if (open === 0) return null;
  return open === 1
    ? 'One post has no product or link yet.'
    : `${open} posts have no product or link yet.`;
}

/** The public page as it would be after saving. */
export function toPreview(draft: BioDraft, now: number): PublicBioPage {
  return {
    title: draft.title.trim() || 'Your brand',
    headline: draft.headline.trim() || null,
    avatarUrl: draft.avatarUrl.trim() || null,
    theme: draft.theme,
    links: filledLinks(draft).map(({ key, label }) => ({ id: key, label: label || 'Link' })),
    look: draft.ownLook ? draft.look : null,
    layout: draft.layout,
    noindex: draft.noindex,
    sells: draft.items.length > 0,
    items: publicItems(
      draft.items.map((item) => ({ ...item, id: item.key })),
      now
    ),
  };
}

export function productItem(
  product: ShopProduct,
  variantId: string | null,
  now: number,
  key: string
): ItemDraft {
  return {
    ...productSnapshot(product, variantId, now),
    key,
    kind: 'product',
    productId: product.id,
    variantId,
    postGroup: null,
    postTitle: '',
    postImageUrl: null,
    coverUrl: null,
    url: '',
    clicks: 0,
    product,
  };
}

export function postItem(
  { group, content, media }: Pick<PostListItem, 'group' | 'content' | 'media'>,
  key: string
): ItemDraft {
  const [first] = media;
  const title = firstWords(content) ?? 'Post';
  return {
    title,
    postTitle: title,
    // Only what the server will take as well.
    postImageUrl: first?.type === 'image' && isBioImage(first.url) ? first.url : null,
    coverUrl: null,
    imageUrl: null,
    key,
    kind: 'post',
    productId: null,
    variantId: null,
    postGroup: group,
    url: '',
    clicks: 0,
    product: null,
    price: null,
    priceFrom: false,
    compareAtPrice: null,
    currency: null,
    available: true,
    active: true,
    priceCheckedAt: null,
  };
}

/** The same item with another product or variant behind it. */
export function withProduct(
  item: ItemDraft,
  product: ShopProduct,
  variantId: string | null,
  now: number
): ItemDraft {
  const sold = productItem(product, variantId, now, item.key);
  const { id, clicks, kind, postGroup, postTitle, postImageUrl, coverUrl } = item;
  return { ...sold, id, clicks, kind, postGroup, postTitle, postImageUrl, coverUrl };
}

/** A post that goes to a link again instead of a product. */
export function withoutProduct(item: ItemDraft): ItemDraft {
  const { id, clicks, key, postGroup, postTitle, postImageUrl, coverUrl } = item;
  const plain = postItem({ group: postGroup!, content: '', media: [] }, key);
  return { ...plain, id, clicks, title: postTitle, postTitle, postImageUrl, coverUrl };
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Where a dragged row belongs: after every other row whose middle is above the pointer. */
export function dropIndex(middles: readonly number[], pointer: number, from: number): number {
  return middles.filter((middle, index) => index !== from && middle < pointer).length;
}
