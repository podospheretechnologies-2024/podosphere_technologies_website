import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { BIO_NETWORK_LABELS, type BioBlock } from '../../../config/bio';
import { imageAtWidth, imageSrcSet } from '../../../lib/bio-image';
import { lookOf, lookVariables } from '../../../lib/bio-look';
import type { BioLook, PublicBioPage } from '../../../types/bio';
import { NetworkIcon } from './bio-icons';
import { PostGrid, ShopGrid } from './bio-shop';
import { focusRing } from './focus-ring';

/** The first letter as people see it: "श्री" is one, though it is four characters. */
function firstLetter(title: string): string {
  const [first] = new Intl.Segmenter('hi', { granularity: 'grapheme' }).segment(title.trim());
  return first?.segment.toUpperCase() ?? '•';
}

function Mark({ page, look }: { page: PublicBioPage; look: BioLook }) {
  if (look.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageAtWidth(look.logoUrl, 480)}
        alt=""
        className="h-auto max-h-16 w-auto max-w-[13rem] object-contain"
      />
    );
  }
  const round = 'size-24 rounded-full ring-4 ring-[var(--bio-bg)]';
  if (page.avatarUrl) {
    const src = imageAtWidth(page.avatarUrl, 360);
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" className={cn(round, 'object-cover')} />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        round,
        'flex items-center justify-center bg-[var(--bio-label)] text-3xl font-semibold text-[var(--bio-label-ink)]'
      )}
    >
      {firstLetter(page.title)}
    </span>
  );
}

function Header({ page, look }: { page: PublicBioPage; look: BioLook }) {
  // A logo stands on a plate in the colour of the page, a round picture overlaps the cover.
  const onCover = look.logoUrl
    ? '-mt-11 rounded-[var(--bio-photo-radius)] bg-[var(--bio-bg)] px-6 py-4'
    : '-mt-14';
  return (
    <header className="flex flex-col items-center">
      {look.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageAtWidth(look.coverUrl, 1080)}
          srcSet={imageSrcSet(look.coverUrl, [480, 720, 1080])}
          sizes="(min-width: 560px) 560px, 100vw"
          alt=""
          fetchPriority="high"
          className="aspect-video w-full bg-[var(--bio-tint)] object-cover @lg:mt-6 @lg:rounded-[var(--bio-photo-radius)]"
        />
      )}
      <div className={cn('relative max-w-[85%]', look.coverUrl ? onCover : 'mt-10')}>
        <Mark page={page} look={look} />
      </div>
      <div className="flex w-full flex-col items-center px-4 text-center">
        <h1
          className={cn(
            'leading-tight font-semibold text-balance [overflow-wrap:anywhere]',
            // Under a logo the name is said already, so it steps back.
            look.logoUrl ? 'text-lg' : 'text-[1.375rem]',
            look.coverUrl && look.logoUrl ? 'mt-0' : 'mt-4'
          )}
        >
          {page.title}
        </h1>
        {page.headline && (
          <p className="mt-1.5 max-w-[36ch] text-[15px] leading-relaxed text-pretty [overflow-wrap:anywhere] text-[var(--bio-soft)]">
            {page.headline}
          </p>
        )}
        {look.socials.length > 0 && (
          <ul className="mt-1 -mb-2 flex flex-wrap justify-center gap-0.5">
            {look.socials.map(({ network, url }) => (
              <li key={`${network} ${url}`}>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener nofollow"
                  aria-label={BIO_NETWORK_LABELS[network]}
                  className={cn('flex size-11 items-center justify-center rounded-full', focusRing)}
                >
                  <NetworkIcon network={network} className="size-5" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </header>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="px-4">
      <h2 className="mb-3.5 text-lg leading-tight font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** A page with products or with the client's own look. Works without any script in the browser. */
export function BrandBioPage({ page }: { page: PublicBioPage }) {
  const look = lookOf(page);
  const products = page.items.filter(({ kind }) => kind === 'product');
  const posts = page.items.filter(({ kind }) => kind === 'post');
  const blocks: Record<BioBlock, ReactNode> = {
    shop: products.length > 0 && (
      <Block key="shop" title="Shop">
        <ShopGrid items={products} />
      </Block>
    ),
    posts: posts.length > 0 && (
      <Block key="posts" title="Shop the post">
        <PostGrid items={posts} />
      </Block>
    ),
    links: page.links.length > 0 && (
      <nav key="links" aria-label="Links" className="flex flex-col gap-3 px-4">
        {page.links.map((link) => (
          <a
            key={link.id}
            href={`/bl/${link.id}`}
            target="_blank"
            rel="noopener nofollow"
            className={cn(
              'flex min-h-[3.25rem] items-center justify-center rounded-[min(var(--bio-button-radius),1.75rem)] border border-[var(--bio-button-line)] bg-[var(--bio-button)] px-5 py-3 text-center text-[15px] leading-snug font-medium [overflow-wrap:anywhere] text-[var(--bio-button-ink)] transition-opacity hover:opacity-90 motion-reduce:transition-none',
              focusRing
            )}
          >
            {link.label}
          </a>
        ))}
      </nav>
    ),
  };
  const shown = page.layout.map((block) => blocks[block]).filter(Boolean);
  return (
    <main
      style={lookVariables(look) as CSSProperties}
      className="@container flex min-h-full flex-1 flex-col items-center bg-[var(--bio-bg)] [font-family:var(--bio-font)] text-[var(--bio-ink)]"
    >
      <div className="flex w-full max-w-[35rem] flex-col gap-9 pb-14">
        <Header page={page} look={look} />
        {shown.length > 0 ? (
          shown
        ) : (
          <p className="text-center text-sm text-[var(--bio-soft)]">Nothing here yet.</p>
        )}
      </div>
    </main>
  );
}
