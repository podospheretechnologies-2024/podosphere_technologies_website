'use client';

import { Loader2 } from 'lucide-react';
import Image from 'next/image';
import { cn } from '@/shared/lib/cn';
import { PICTURE_FORMAT_INFO, type PictureFormat } from '../../../config/product-post';
import { usePicturePreview } from './use-picture-preview';

/** One picture exactly as it would be saved, with what a person should know about it. */
export function PicturePreview({
  request,
  format,
  name,
  path,
}: {
  /** What the server needs to draw it, without the format. */
  request: object;
  format: PictureFormat;
  /** What is on it, for people who cannot see it. */
  name: string;
  /** See `usePicturePreview`. */
  path?: string;
}) {
  const { url, warnings, error, isLoading, retry } = usePicturePreview(request, format, path);
  const { label, width, height } = PICTURE_FORMAT_INFO[format];
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <div
        className="border-border bg-surface-muted relative w-full overflow-hidden rounded-lg border"
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        {url && !error && (
          <Image
            src={url}
            alt={`${label} picture of ${name}`}
            fill
            unoptimized
            loading="eager"
            sizes="400px"
            className={cn('transition-opacity', isLoading && 'opacity-50')}
          />
        )}
        {isLoading && (
          <span role="status" className="absolute inset-0 flex items-center justify-center">
            <Loader2 aria-hidden className="text-muted-foreground size-6 animate-spin" />
            <span className="sr-only">Drawing the picture</span>
          </span>
        )}
        {error && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-xs">
            <span role="alert" className="text-danger">
              {error}
            </span>
            <button type="button" onClick={retry} className="text-primary underline">
              Try again
            </button>
          </span>
        )}
      </div>
      <figcaption className="text-xs">
        <span className="font-medium">{label}</span>{' '}
        <span className="text-muted-foreground tabular-nums">
          {width} × {height}
        </span>
        {warnings.map((warning) => (
          <span key={warning} className="text-warning mt-0.5 block">
            {warning}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
