'use client';

import dayjs from 'dayjs';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { ApiError } from '@/shared/lib/fetcher';
import { AI_PROMPT_MAX_LENGTH } from '../../../config/ai';
import { preferPages } from '../../../config/channel-traits';
import { SOCIAL_BASE_PATH } from '../../../config/navigation';
import {
  PICTURE_FORMAT_INFO,
  PRODUCT_LAYOUTS,
  PRODUCT_POST_LIMITS,
  PRODUCT_POST_PATH,
  takesFormat,
} from '../../../config/product-post';
import { useAiStatus } from '../../../hooks/use-ai-status';
import { useChannels } from '../../../hooks/use-channels';
import { usePostRights } from '../../../hooks/use-client-rights';
import { generatePosts } from '../../../lib/ai.client';
import { postRightsHint } from '../../../lib/post-rights';
import { formatPostDate } from '../../../lib/posts.client';
import { productCaption, productFacts } from '../../../lib/product-caption';
import { layoutProblem, productCard } from '../../../lib/product-card';
import type {
  ProductDuplicate,
  SaveProductPostResult,
  ShopProduct,
} from '../../../types/product-post';
import type { ChannelItem } from '../../../types/integration';
import { errorText, growthCall } from '../growth-api';
import { Empty, ErrorLine, Panel, Pill } from '../growth-ui';
import { couponOf, DesignStep, type Design } from './design-step';
import { ProductPicker } from './product-picker';
import { draftCount, isUsable, SaveStep, type PickedChannels } from './save-step';
import { useShopProducts } from './use-shop-products';

const SEARCH_WAIT_MS = 400;

function useDebounced(value: string, wait: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return settled;
}

/** Feed and pin to every channel that can take it; a story only when somebody asks for one. */
function defaultChannels(channels: readonly ChannelItem[]): PickedChannels {
  const usable = preferPages(channels.filter(isUsable));
  const of = (format: 'feed' | 'pin') =>
    usable
      .filter((channel) => takesFormat(channel.providerIdentifier, format))
      .map((channel) => channel.id);
  return { feed: of('feed'), story: [], pin: of('pin') };
}

const dayLink = (date: string) =>
  `${SOCIAL_BASE_PATH}/calendar?day=${dayjs(date).format('YYYY-MM-DD')}`;

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <span className="bg-primary/10 text-primary flex size-6 items-center justify-center rounded-full text-xs">
            {number}
          </span>
          {title}
        </span>
      }
    >
      {children}
    </Panel>
  );
}

export function SavedDrafts({
  result,
  onAgain,
}: {
  result: SaveProductPostResult;
  onAgain: () => void;
}) {
  const { drafts, warnings } = result;
  return (
    <Panel title={drafts.length === 1 ? 'Draft saved' : `${drafts.length} drafts saved`}>
      <p className="text-muted-foreground text-sm">
        Nothing is scheduled yet. Open a draft in the Calendar to check it and plan it.
      </p>
      <ul className="divide-border divide-y text-sm">
        {drafts.map((draft) => (
          <li key={draft.group} className="flex flex-wrap items-center gap-2 py-2">
            <Pill tone="warn">Draft</Pill>
            <span className="font-medium">{PICTURE_FORMAT_INFO[draft.format].label}</span>
            <span className="text-muted-foreground min-w-0 break-words">
              {draft.channels.join(', ')}
              {draft.pictures > 1 ? ` · ${draft.pictures} pictures` : ''}
            </span>
            <Link href={dayLink(draft.date)} className="text-primary ml-auto underline">
              {formatPostDate(draft.date)}
            </Link>
          </li>
        ))}
      </ul>
      {warnings.map((warning) => (
        <p key={warning} className="text-warning text-sm">
          {warning}
        </p>
      ))}
      <div>
        <Button variant="secondary" onClick={onAgain}>
          Make another post
        </Button>
      </div>
    </Panel>
  );
}

export function DuplicateNotice({
  duplicates,
  isSaving,
  onConfirm,
}: {
  duplicates: readonly ProductDuplicate[];
  isSaving: boolean;
  onConfirm: () => void;
}) {
  return (
    <div role="alert" className="border-warning/40 bg-warning/10 rounded-lg border p-3 text-sm">
      <p className="font-medium">There is an open post with this already:</p>
      <ul className="my-1.5 list-disc pl-5">
        {duplicates.map((duplicate) => (
          <li key={duplicate.productId}>
            {duplicate.name}:{' '}
            <Link href={dayLink(duplicate.date)} className="text-primary underline">
              {duplicate.state === 'queue' ? 'scheduled' : 'draft'},{' '}
              {formatPostDate(duplicate.date)}
            </Link>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="secondary" disabled={isSaving} onClick={onConfirm}>
        Save anyway
      </Button>
    </div>
  );
}

/** Pictures and draft posts from the products of the client's Shopify store. */
export function ProductPostsTab({ startWith = [] }: { startWith?: ShopProduct[] }) {
  const rights = usePostRights();
  const [search, setSearch] = useState('');
  const shop = useShopProducts(useDebounced(search.trim(), SEARCH_WAIT_MS));
  const { data: channelData, error: channelError } = useChannels();
  const { data: ai } = useAiStatus();

  const [picked, setPicked] = useState<ShopProduct[]>(startWith);
  const [variants, setVariants] = useState<Record<string, string | null>>({});
  const [wanted, setWanted] = useState<Partial<Design>>({});
  const [shownId, setShownId] = useState<string | null>(null);
  const [ownCaption, setOwnCaption] = useState<string | null>(null);
  const [ownChannels, setOwnChannels] = useState<PickedChannels | null>(null);
  const [date, setDate] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<ProductDuplicate[]>([]);
  const [result, setResult] = useState<SaveProductPostResult | null>(null);
  const lastRequest = useRef({ body: '', id: '' });

  const cards = picked.map((product) => productCard(product, variants[product.id]));
  // A layout that no longer fits what is picked gives way, and comes back when it fits again.
  const layout =
    [wanted.layout ?? 'price-card', ...PRODUCT_LAYOUTS].find(
      (entry) => layoutProblem(entry, cards) === null
    ) ?? 'clean';
  const design: Design = {
    layout,
    look: wanted.look ?? 'brand',
    language: wanted.language ?? shop.language,
    coupon: wanted.coupon ?? '',
  };
  const coupon = couponOf(design.coupon);
  const words = { products: cards, layout, language: design.language, coupon };
  const caption = ownCaption ?? productCaption(words);
  const links = picked.map((product, index) => ({
    name: cards[index].name,
    url: product.url ?? '',
  }));
  const channels = channelData?.channels ?? [];
  const chosen = ownChannels ?? defaultChannels(channels);
  const count = draftCount(chosen, channels, picked.length);

  async function improve() {
    const { variations } = await generatePosts({
      content: productFacts(words).slice(0, AI_PROMPT_MAX_LENGTH),
      format: 'post',
      maxLength: 600,
    });
    const text = variations[0]?.[0]?.trim();
    if (!text) throw new Error('The AI gave no text. Try again.');
    setOwnCaption(text.slice(0, PRODUCT_POST_LIMITS.caption));
  }

  async function save(duplicatesOk: boolean) {
    const body = {
      items: picked.map((product) => ({
        productId: product.id,
        variantId: variants[product.id] ?? null,
        // A sold out product can only be picked with "Use anyway".
        soldOutOk: productCard(product, variants[product.id]).soldOut,
      })),
      layout,
      look: design.look,
      language: design.language,
      coupon,
      caption,
      channels: chosen,
      date: date ? new Date(date).toISOString() : null,
      duplicatesOk,
    };
    // The same save gets the same id, so pressing again after a lost answer makes nothing twice.
    const text = JSON.stringify(body);
    if (lastRequest.current.body !== text) {
      lastRequest.current = { body: text, id: crypto.randomUUID() };
    }
    setIsSaving(true);
    setError(null);
    setDuplicates([]);
    try {
      setResult(
        await growthCall<SaveProductPostResult>(PRODUCT_POST_PATH, 'POST', {
          requestId: lastRequest.current.id,
          ...body,
        })
      );
    } catch (failure) {
      const found =
        failure instanceof ApiError
          ? (failure.body as { duplicates?: ProductDuplicate[] } | null)?.duplicates
          : undefined;
      if (found?.length) setDuplicates(found);
      else setError(errorText(failure));
    } finally {
      setIsSaving(false);
    }
  }

  function again() {
    lastRequest.current = { body: '', id: '' };
    setResult(null);
    setPicked([]);
    setVariants({});
    setOwnCaption(null);
    setDate('');
  }

  if (result) return <SavedDrafts result={result} onAgain={again} />;

  const couponWrong = Boolean(design.coupon.trim()) && !coupon;
  return (
    <div className="flex flex-col gap-4">
      <Step number={1} title="Pick products">
        <ProductPicker
          shop={shop}
          search={search}
          onSearch={setSearch}
          picked={picked}
          onChange={(next) => {
            setPicked(next);
            setDuplicates([]);
          }}
        />
      </Step>
      {!rights.canDraft && <Empty>{postRightsHint(rights)}</Empty>}
      {rights.canDraft && picked.length > 0 && (
        <>
          <Step number={2} title="Choose the look">
            <DesignStep
              products={picked}
              cards={cards}
              variants={variants}
              onVariant={(id, variantId) => setVariants({ ...variants, [id]: variantId })}
              design={design}
              onDesign={(change) => setWanted({ ...wanted, ...change })}
              shownId={shownId ?? picked[0].id}
              onShow={setShownId}
              brandReady={shop.brandReady}
            />
          </Step>
          <Step number={3} title="Caption and channels">
            {channelError && <ErrorLine error={errorText(channelError)} />}
            {!channelData && !channelError && <Empty>Loading the channels…</Empty>}
            {channelData && (
              <SaveStep
                caption={caption}
                isOwnCaption={ownCaption !== null}
                onCaption={setOwnCaption}
                onAi={ai?.configured ? improve : undefined}
                links={links}
                language={design.language}
                channels={channels}
                providers={channelData.providers}
                picked={chosen}
                onPicked={setOwnChannels}
                date={date}
                onDate={setDate}
                products={picked.length}
              />
            )}
            {duplicates.length > 0 && (
              <DuplicateNotice
                duplicates={duplicates}
                isSaving={isSaving}
                onConfirm={() => void save(true)}
              />
            )}
            <div className="border-border flex flex-wrap items-center gap-3 border-t pt-3">
              <Button
                disabled={isSaving || count === 0 || !caption.trim() || couponWrong}
                onClick={() => void save(false)}
              >
                {isSaving ? 'Making the pictures…' : 'Save drafts'}
              </Button>
              <span className="text-muted-foreground text-sm">
                {count === 0
                  ? 'Pick at least one channel.'
                  : `Makes ${count} ${count === 1 ? 'draft' : 'drafts'}. Nothing is published.`}
              </span>
              <ErrorLine error={error} />
            </div>
          </Step>
        </>
      )}
    </div>
  );
}
