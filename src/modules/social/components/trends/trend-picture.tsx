'use client';

import { Film } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';

/**
 * A small picture straight from Instagram or YouTube; nothing is copied to our server. Such an
 * address stops working after a while, so there is always something to show in its place.
 */
export function TrendPicture({ url, className }: { url: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div
      className={cn(
        'bg-surface-muted text-muted-foreground flex items-center justify-center overflow-hidden rounded-lg',
        className
      )}
    >
      {url && failed !== url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(url)}
          className="size-full object-cover"
        />
      ) : (
        <Film aria-hidden className="size-6" />
      )}
    </div>
  );
}
