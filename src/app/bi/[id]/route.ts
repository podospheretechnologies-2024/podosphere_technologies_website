import { after, NextResponse } from 'next/server';
import { bioPublicService } from '@/modules/social/server/bio-pages/bio-public.service';

type Context = { params: Promise<{ id: string }> };

/** A tap on a product or a post of a link-in-bio page: counted, then on to the shop. */
export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  const trimmed = id?.trim();
  if (!trimmed) {
    return new NextResponse('Not found', { status: 404 });
  }

  const destination = await bioPublicService.resolveItem(trimmed);
  if (!destination) {
    return new NextResponse('Not found', { status: 404 });
  }

  after(async () => {
    try {
      await bioPublicService.recordItemClick(trimmed);
    } catch {
      // Click logging must never break the redirect.
    }
  });

  return NextResponse.redirect(destination, 302);
}
