import { useEffect, useState } from 'react';
import {
  PICTURE_WARNINGS_HEADER,
  PRODUCT_POST_PATH,
  type CaptionLanguage,
  type PictureFormat,
  type ProductLayout,
  type ProductLook,
} from '../../../config/product-post';
import type { ProductFacts } from '../../../lib/product-card';
import { errorText, GROWTH_API } from '../growth-api';

/** What the server needs for one picture of a product. */
export interface PreviewRequest {
  productId: string;
  variantId: string | null;
  pictureName: string | null;
  /** Makes a new picture when the shop's price changed, too. */
  shown: ProductFacts;
  layout: ProductLayout;
  look: ProductLook;
  language: CaptionLanguage;
  coupon: string | null;
}

export interface PicturePreview {
  /** The last picture; it stays while the next one is drawn. */
  url: string | null;
  warnings: string[];
  error: string | null;
  isLoading: boolean;
  retry: () => void;
}

/** Quick changes, such as typing a code, ask for one picture and not one per letter. */
const WAIT_MS = 450;

function readWarnings(header: string | null): string[] {
  try {
    const list = JSON.parse(decodeURIComponent(header ?? '[]')) as unknown;
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The picture as the server would save it. A newer request cancels the one before it. `path` is the
 * part of the Growth desk that draws it.
 */
export function usePicturePreview(
  request: object,
  format: PictureFormat,
  path: string = PRODUCT_POST_PATH
): PicturePreview {
  const [shown, setShown] = useState<{ url: string; warnings: string[] } | null>(null);
  const [answer, setAnswer] = useState<{ key: string; error: string | null } | null>(null);
  const [round, setRound] = useState(0);
  const body = JSON.stringify({ ...request, format });
  const key = `${round} ${body}`;

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${GROWTH_API}${path}/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: abort.signal,
        });
        if (!response.ok) {
          const answer = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(answer?.error ?? 'The preview could not be made.');
        }
        const warnings = readWarnings(response.headers.get(PICTURE_WARNINGS_HEADER));
        const url = URL.createObjectURL(await response.blob());
        if (abort.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        setShown({ url, warnings });
        setAnswer({ key, error: null });
      } catch (error) {
        if (!abort.signal.aborted) setAnswer({ key, error: errorText(error) });
      }
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [body, key, path]);

  // Frees the picture before it once another one is on screen.
  const url = shown?.url;
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const isCurrent = answer?.key === key;
  return {
    url: url ?? null,
    warnings: isCurrent && !answer.error ? (shown?.warnings ?? []) : [],
    error: isCurrent ? answer.error : null,
    isLoading: !isCurrent,
    retry: () => setRound((value) => value + 1),
  };
}
