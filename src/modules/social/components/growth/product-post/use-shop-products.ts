import useSWRInfinite from 'swr/infinite';
import { fetcher } from '@/shared/lib/fetcher';
import { PRODUCT_POST_PATH, type CaptionLanguage } from '../../../config/product-post';
import { useClientScopeKey } from '../../../hooks/use-client-scope';
import type { ShopProduct, ShopProductsResponse } from '../../../types/product-post';
import { GROWTH_API } from '../growth-api';

export interface ShopProducts {
  /** Undefined until Shopify answered the first time. */
  state: ShopProductsResponse['state'] | undefined;
  products: ShopProduct[];
  language: CaptionLanguage;
  brandReady: boolean;
  hasMore: boolean;
  isLoading: boolean;
  error: string | null;
  loadMore: () => void;
  retry: () => void;
}

/** Active products of the selected client's store, page by page. */
export function useShopProducts(search: string): ShopProducts {
  const scopeKey = useClientScopeKey();
  const { data, error, isValidating, size, setSize, mutate } = useSWRInfinite<
    ShopProductsResponse,
    Error
  >(
    (index, before: ShopProductsResponse | null) => {
      const cursor = before?.state === 'ok' ? before.nextCursor : null;
      if (index > 0 && !cursor) return null;
      const query = new URLSearchParams();
      if (search) query.set('q', search);
      if (cursor) query.set('cursor', cursor);
      return [`${GROWTH_API}${PRODUCT_POST_PATH}/products?${query}`, scopeKey];
    },
    ([url]: [string, string]) => fetcher<ShopProductsResponse>(url),
    {
      revalidateOnFocus: false,
      revalidateFirstPage: false,
      keepPreviousData: true,
      // Shopify counts every question, so a busy store is only asked again by a person.
      shouldRetryOnError: false,
    }
  );
  const first = data?.[0];
  const last = data?.[data.length - 1];
  return {
    state: first?.state,
    products: data?.flatMap((page) => (page.state === 'ok' ? page.products : [])) ?? [],
    language: first?.state === 'ok' ? first.language : 'english',
    brandReady: first?.state === 'ok' ? first.brandReady : true,
    hasMore: last?.state === 'ok' && last.nextCursor !== null,
    isLoading: isValidating,
    error: error?.message ?? null,
    loadMore: () => void setSize(size + 1),
    retry: () => void mutate(),
  };
}
