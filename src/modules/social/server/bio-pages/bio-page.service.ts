import 'server-only';
import { randomUUID } from 'node:crypto';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { OWN_MEDIA_PATTERN } from '../../config/bio';
import { BIO_PAGE_SLUG_MAX_LENGTH } from '../../config/settings';
import { isBioImage } from '../../lib/bio-image';
import { blockOrder } from '../../lib/bio-look';
import type { BioPageItem } from '../../types/bio';
import { mediaRepository } from '../media/media.repository';
import { buildItems } from './bio-items.service';
import { toPageItem } from './bio-page.mapper';
import { bioPageRepository } from './bio-page.repository';
import { isHttpsUrl, type SaveBioPageBody } from './bio-page.schema';

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BIO_PAGE_SLUG_MAX_LENGTH);
  return base || `page-${randomUUID().slice(0, 8)}`;
}

/** Single selected client → that id; 'all' → null (agency-shared). */
function customerIdForWrite(scope: ClientScope): string | null {
  return singleAssignedCustomerId(scope);
}

async function uniqueSlug(desired: string, exceptId?: string): Promise<string> {
  let candidate = desired;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const taken = await bioPageRepository.slugTaken(candidate, exceptId);
    if (!taken) return candidate;
    const suffix = `-${randomUUID().slice(0, 4)}`;
    candidate = `${desired.slice(0, BIO_PAGE_SLUG_MAX_LENGTH - suffix.length)}${suffix}`;
  }
  throw new HttpError(409, 'Could not find a free link; try a different one');
}

function pageScalars(body: SaveBioPageBody, slug: string) {
  return {
    slug,
    title: body.title,
    headline: body.headline ?? null,
    avatarUrl: body.avatarUrl ?? null,
    theme: body.theme,
    published: body.published,
    look: body.look,
    layout: body.layout && blockOrder(body.layout),
    noindex: body.noindex,
  };
}

/** The client a page belongs to, whatever client is on screen: products and posts are only theirs. */
function pageScope(organizationId: string, customerId: string | null): ClientScope {
  return { organizationId, customerIds: customerId ? [customerId] : 'unassigned' };
}

/** Addresses that were on the page before may stay as they are; new ones have to be safe. */
async function assertNewAddresses(
  scope: ClientScope,
  body: SaveBioPageBody,
  before: BioPageItem | null
): Promise<void> {
  const known = new Set(before?.links.map((link) => link.url));
  const plain = body.links.find((link) => !known.has(link.url) && !isHttpsUrl(link.url));
  if (plain) {
    throw new HttpError(400, `The link of “${plain.label}” must start with https://`);
  }
  const covers = body.items?.map((item) => (item.kind === 'post' ? item.coverUrl : null)) ?? [];
  const old = [
    before?.avatarUrl,
    before?.look?.logoUrl,
    before?.look?.coverUrl,
    ...(before?.items.map((item) => item.coverUrl) ?? []),
  ];
  const pictures = [body.avatarUrl, body.look?.logoUrl, body.look?.coverUrl, ...covers].filter(
    (url): url is string => Boolean(url) && !old.includes(url)
  );
  if (!pictures.every(isBioImage)) {
    throw new HttpError(400, 'Pick the picture from the media library');
  }
  for (const url of pictures.filter((entry) => OWN_MEDIA_PATTERN.test(entry))) {
    if (!(await mediaRepository.findUsableByPath(scope, url))) {
      throw new HttpError(404, 'This picture is not in the media library of the client');
    }
  }
}

export const bioPageService = {
  async list(scope: ClientScope): Promise<BioPageItem[]> {
    return (await bioPageRepository.list(scope)).map(toPageItem);
  },

  async create(scope: ClientScope, body: SaveBioPageBody): Promise<BioPageItem> {
    const customerId = customerIdForWrite(scope);
    const owner = pageScope(scope.organizationId, customerId);
    await assertNewAddresses(owner, body, null);
    const items = await buildItems(owner, body.items ?? [], []);
    const slug = await uniqueSlug(body.slug?.trim() || slugify(body.title));
    const page = await bioPageRepository.create(
      scope.organizationId,
      customerId,
      pageScalars(body, slug),
      body.links,
      items
    );
    return toPageItem(page);
  },

  async update(scope: ClientScope, id: string, body: SaveBioPageBody): Promise<BioPageItem> {
    const existing = await bioPageRepository.findById(scope, id);
    if (!existing) {
      throw new HttpError(404, 'Link page not found');
    }
    const before = toPageItem(existing);
    const owner = pageScope(existing.organizationId, existing.customerId);
    await assertNewAddresses(owner, body, before);
    const items = body.items && (await buildItems(owner, body.items, before.items));
    const desired = body.slug?.trim() || existing.slug;
    const slug = desired === existing.slug ? existing.slug : await uniqueSlug(desired, id);
    const page = await bioPageRepository.save(id, pageScalars(body, slug), body.links, items);
    return toPageItem(page);
  },

  async remove(scope: ClientScope, id: string): Promise<void> {
    const existing = await bioPageRepository.findById(scope, id);
    if (!existing) {
      throw new HttpError(404, 'Link page not found');
    }
    await bioPageRepository.softDelete(id);
  },
};
