import 'server-only';
import type { ClientScope } from '@/shared/server/client-scope';
import type { PinterestBoardsResponse } from '../../../../types/pinterest';
import { findPinterestChannel, pinterestReader } from './pinterest-read';

/** The largest page Pinterest gives. */
const PAGE_SIZE = 250;
const MAX_PAGES = 4;
/** As in `pinterestOptionsSchema`, so a picked board can always be saved. */
const NAME_MAX_LENGTH = 180;

interface BoardPage {
  items?: { id?: string; name?: string; is_ads_only?: boolean }[];
  bookmark?: string | null;
}

/** The boards of a channel, live from Pinterest. Boards for ads only cannot take a normal pin. */
export async function listPinterestBoards(
  scope: ClientScope,
  integrationId: string
): Promise<PinterestBoardsResponse> {
  const integration = await findPinterestChannel(scope, integrationId);
  const get = await pinterestReader(integration);

  const boards = new Map<string, string>();
  let bookmark: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result: BoardPage = await get('/boards', {
      page_size: String(PAGE_SIZE),
      ...(bookmark ? { bookmark } : {}),
    });
    for (const { id, name, is_ads_only: adsOnly } of result.items ?? []) {
      if (id && !adsOnly) boards.set(id, (name?.trim() || 'Board').slice(0, NAME_MAX_LENGTH));
    }
    bookmark = result.bookmark;
    if (!bookmark) break;
  }

  const settings = integration.additionalSettings as { boardId?: unknown } | null;
  return {
    boards: [...boards].map(([id, name]) => ({ id, name })),
    more: Boolean(bookmark),
    defaultBoardId: typeof settings?.boardId === 'string' ? settings.boardId || null : null,
  };
}
