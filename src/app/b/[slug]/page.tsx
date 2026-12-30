import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { after } from 'next/server';
import { cache } from 'react';
import { bioJakarta } from '@/modules/social/components/bio/fonts';
import { BioPageView } from '@/modules/social/components/bio/public/bio-page-view';
import { imageAtWidth } from '@/modules/social/lib/bio-image';
import { isClassicPage } from '@/modules/social/lib/bio-look';
import { awaitPrices } from '@/modules/social/server/bio-pages/bio-prices.service';
import {
  bioPublicService,
  type PublicBioResult,
} from '@/modules/social/server/bio-pages/bio-public.service';
import type { PublicBioPage } from '@/modules/social/types/bio';
import { getServerEnv } from '@/shared/lib/env';

type Params = { params: Promise<{ slug: string }> };

// Public page: always rendered at request time against the database.
export const dynamic = 'force-dynamic';

/** Once per visit, for the head and the body of the page. */
const loadPage = cache((slug: string) => bioPublicService.getPage(slug));

/** The page with prices that were just read again, when the shop is quick; else as it was. */
async function withNewPrices(slug: string, result: PublicBioResult): Promise<PublicBioResult> {
  if (!result.pricesAreOld) return result;
  try {
    const isNew = await awaitPrices(result.id, (work) => after(() => work));
    return (isNew && (await bioPublicService.getPage(slug))) || result;
  } catch {
    return result;
  }
}

/** The picture of a shared link: the cover, else the first product, else the logo. */
function shareImage({ look, items }: PublicBioPage): string | null {
  const picture = look?.coverUrl ?? items.find((item) => item.imageUrl)?.imageUrl ?? look?.logoUrl;
  return picture ? new URL(imageAtWidth(picture, 1200), getServerEnv().APP_URL).toString() : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const result = await loadPage(slug);
  if (!result) {
    return { title: 'Not found' };
  }
  const { page } = result;
  const description = page.headline ?? undefined;
  const image = shareImage(page);
  return {
    // Only the client's name on their own page, not the agency's behind it.
    title: isClassicPage(page) ? page.title : { absolute: page.title },
    description,
    openGraph: {
      title: page.title,
      description,
      type: 'website',
      ...(image ? { images: [image] } : {}),
    },
    robots: { index: !page.noindex },
  };
}

export default async function BioPage({ params }: Params) {
  const { slug } = await params;
  const result = await loadPage(slug);
  if (!result) {
    notFound();
  }

  const { id, page } = await withNewPrices(slug, result);
  after(async () => {
    try {
      await bioPublicService.recordView(id);
    } catch {
      // View counting must never break the page.
    }
  });

  // `contents` keeps the page a direct child of the body for its height.
  return page.look?.font === 'jakarta' ? (
    <div className={`contents ${bioJakarta.variable}`}>
      <BioPageView page={page} />
    </div>
  ) : (
    <BioPageView page={page} />
  );
}
