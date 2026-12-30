'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { BIO_LIMITS } from '../../../config/bio';
import { BIO_LINK_URL_MAX_LENGTH } from '../../../config/settings';
import { pictureOf } from '../../../lib/bio-items';
import { MediaPicker } from '../../posts/composer/media-picker';
import { postItem, withoutProduct, withProduct, type ItemDraft } from './bio-draft';
import { clicksLabel, ItemFacts, ItemThumb, VariantSelect } from './item-row';
import { PickPosts } from './pick-posts';
import { PickProducts } from './pick-products';
import { ReorderList } from './reorder-list';
import type { PickSectionProps } from './section';
import { PICK_CLIENT } from './shop-section';

/** Why a tile shows no picture, or not one of the post; null when there is nothing to say. */
function coverHint(item: ItemDraft): string | null {
  if (item.postImageUrl || item.coverUrl) return null;
  return item.imageUrl
    ? 'This video has no cover, so the photo of the product is shown.'
    : 'This video has no cover, so the tile is empty. Choose one, or a product with a photo.';
}

export function PostsSection({ draft, set, now, oneClient }: PickSectionProps) {
  const [adding, setAdding] = useState(false);
  /** The post that somebody is choosing a product for. */
  const [choosing, setChoosing] = useState<string | null>(null);
  /** The post that somebody is choosing a cover for. */
  const [covering, setCovering] = useState<string | null>(null);
  const posts = draft.items.filter(({ kind }) => kind === 'post');
  const others = draft.items.filter(({ kind }) => kind !== 'post');
  const change = (next: ItemDraft[]) => set({ items: [...others, ...next] });
  const update = (key: string, to: (item: ItemDraft) => ItemDraft) =>
    set((current) => ({
      items: current.items.map((item) => (item.key === key ? to(item) : item)),
    }));
  const room = BIO_LIMITS.posts - posts.length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          Posts{' '}
          <span className="text-muted-foreground font-normal">
            {posts.length} of {BIO_LIMITS.posts}
          </span>
        </h3>
        <Button size="sm" onClick={() => setAdding(true)} disabled={!oneClient || room <= 0}>
          Add posts
        </Button>
      </div>
      {!oneClient && <p className="text-muted-foreground text-sm">{PICK_CLIENT}</p>}
      {posts.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No posts yet. Show published posts here and send each one to the product in it.
        </p>
      ) : (
        <ReorderList label="Posts" items={posts} nameOf={(item) => item.title} onChange={change}>
          {(item) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-start gap-3">
                <ItemThumb url={pictureOf(item)} />
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                  <span className="line-clamp-2 text-sm leading-snug font-medium">
                    {item.title}
                  </span>
                  {item.productId ? (
                    <ItemFacts item={item} now={now} />
                  ) : (
                    <>
                      <Input
                        aria-label={`Link of ${item.title}`}
                        type="url"
                        value={item.url}
                        onChange={(event) =>
                          update(item.key, (entry) => ({ ...entry, url: event.target.value }))
                        }
                        maxLength={BIO_LINK_URL_MAX_LENGTH}
                        placeholder="https://… or choose a product"
                        className="h-9"
                      />
                      <span className="text-muted-foreground text-xs">
                        {clicksLabel(item.clicks)}
                      </span>
                    </>
                  )}
                  {coverHint(item) && (
                    <span className="text-muted-foreground text-xs">{coverHint(item)}</span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:pl-14">
                <Button
                  size="sm"
                  variant="secondary"
                  className="whitespace-nowrap"
                  disabled={!oneClient}
                  onClick={() => setChoosing(item.key)}
                >
                  {item.productId ? 'Change product' : 'Choose product'}
                </Button>
                {item.productId && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => update(item.key, withoutProduct)}
                  >
                    Use a link
                  </Button>
                )}
                {!item.postImageUrl && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="whitespace-nowrap"
                    disabled={!oneClient}
                    onClick={() => setCovering(item.key)}
                  >
                    {item.coverUrl ? 'Change cover' : 'Choose cover'}
                  </Button>
                )}
                {item.coverUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => update(item.key, (entry) => ({ ...entry, coverUrl: null }))}
                  >
                    Remove cover
                  </Button>
                )}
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
      <PickPosts
        open={adding}
        max={room}
        taken={posts.map((item) => item.postGroup!)}
        onClose={() => setAdding(false)}
        onPick={(picked) =>
          change([...posts, ...picked.map((post) => postItem(post, crypto.randomUUID()))])
        }
      />
      <PickProducts
        open={choosing !== null}
        title="Which product is in this post?"
        max={1}
        onClose={() => setChoosing(null)}
        onPick={([product]) => {
          if (choosing && product) {
            update(choosing, (item) => withProduct(item, product, null, Date.now()));
          }
        }}
      />
      <MediaPicker
        open={covering !== null}
        alreadySelected={[]}
        onePictureFor="the cover of this post"
        onClose={() => setCovering(null)}
        onInsert={([picture]) => {
          if (covering && picture) {
            update(covering, (item) => ({ ...item, coverUrl: picture.url }));
          }
        }}
      />
    </div>
  );
}
