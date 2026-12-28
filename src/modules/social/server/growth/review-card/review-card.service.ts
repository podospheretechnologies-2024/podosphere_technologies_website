import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  PINTEREST_ALT_TEXT_MAX_LENGTH,
  PINTEREST_TITLE_MAX_LENGTH,
  type PinterestOptions,
} from '../../../config/channel-options';
import { PICTURE_FORMATS } from '../../../config/product-post';
import { REVIEW_SOURCES, type ReviewSource } from '../../../config/review-card';
import { captionLanguageOf } from '../../../lib/product-caption';
import { reviewAlt, reviewerName, reviewSourceLine } from '../../../lib/review-caption';
import { parseReviewLink } from '../../../lib/review-link';
import {
  claimWarning,
  firstNameOf,
  normaliseReview,
  reviewWords,
  reviewWordsProblem,
} from '../../../lib/review-text';
import type { SavedProductDraft } from '../../../types/product-post';
import type {
  PraiseItem,
  ReviewCardsResponse,
  SaveReviewCardResult,
} from '../../../types/review-card';
import { brandKitService } from '../../ai/brand-kit.service';
import { mediaRepository } from '../../media/media.repository';
import type { BrandVisuals } from '../../media/template-renderer';
import { getStorage } from '../../storage/storage.factory';
import type { GrowthClient } from '../growth-scope';
import { assertWanted, queuePicture } from '../product-post/picture-queue';
import { readPhoto, type ProductPhoto } from '../product-post/product-photo';
import type { ProductPicture } from '../product-post/product-picture';
import {
  clientBrand,
  cutTo,
  findStore,
  loadChannels,
  once,
  saveDraft,
  storePicture,
  undoDrafts,
} from '../product-post/product-post.service';
import { remember } from '../product-post/remember';
import type { QrQuery, ReviewPreviewBody, SaveReviewCardBody } from './review-card.schema';
import { renderReviewPicture, type ReviewPictureInput } from './review-picture';
import { qrCardPng, qrPng, qrSvg } from './review-qr';

/** The person who asks: who they are, and whether they may read this client's inbox. */
export interface Reader {
  userId: string;
  canReadInbox: boolean;
}

const CARDS = 50;
const PRAISE = 60;
/** What the triage in the inbox calls it. People can also give a chat a label of their own. */
const PRAISE_LABEL = 'praise';

/** Messages of the client's customers that can still be read on the platform. */
const customerMessages = ({ organizationId, customerId }: GrowthClient) =>
  ({
    direction: 'inbound',
    hiddenAt: null,
    thread: { organizationId, customerId, closedAt: null, hiddenAt: null },
  }) satisfies Prisma.SocialInboxMessageWhereInput;

const sourceOf = (platform: string): ReviewSource =>
  REVIEW_SOURCES.find((source) => source === platform) ?? 'other';

type ReviewFields = Pick<
  ReviewPreviewBody,
  'text' | 'inboxMessageId' | 'hidePersonal' | 'shortenTo' | 'source'
>;

/** The words for the picture. Whoever sends the request never sends them: they are made here. */
async function loadWords(
  gc: GrowthClient,
  body: ReviewFields,
  reader: Reader
): Promise<{ text: string; source: ReviewSource }> {
  let original = body.text ?? '';
  let { source } = body;
  if (body.inboxMessageId) {
    if (!reader.canReadInbox) {
      throw new HttpError(403, 'You need the “Inbox” right on this client to use a message.');
    }
    const message = await prisma.socialInboxMessage.findFirst({
      where: { id: body.inboxMessageId, ...customerMessages(gc) },
      select: { body: true, thread: { select: { platform: true } } },
    });
    if (!message) {
      throw new HttpError(404, 'This comment or message is no longer there. Pick another one.');
    }
    original = message.body;
    source = sourceOf(message.thread.platform);
  }
  const words = reviewWords(original, body);
  const problem = reviewWordsProblem(words);
  if (problem) throw new HttpError(400, problem);
  return { text: words.text, source };
}

const photos = remember<ProductPhoto>({ size: 6, ms: 10 * 60 * 1000 });

/** A picture of this client's media library, or one that the agency shares with every client. */
async function findPhoto(scope: ClientScope, photoId: string | null) {
  if (!photoId) return null;
  const media = await mediaRepository.findUsable(scope, photoId);
  if (!media || media.type !== 'IMAGE') {
    throw new HttpError(404, 'This photo is not in the media library of this client.');
  }
  return () =>
    photos(`${media.organizationId} ${media.id}`, async () => {
      const bytes = await getStorage().read(media.name);
      return readPhoto(bytes).catch(() => {
        throw new HttpError(422, 'This photo cannot be read. Pick a JPG, PNG or WebP.');
      });
    });
}

async function brandOf(gc: GrowthClient): Promise<BrandVisuals> {
  const store = await findStore(gc.scope);
  return clientBrand(gc.scope, { shopName: store?.shopName || gc.customerName });
}
const previewBrand = remember<BrandVisuals>({ size: 20, ms: 60 * 1000 });

function draw(
  picture: Omit<ReviewPictureInput, 'photo'>,
  photo: (() => Promise<ProductPhoto>) | null,
  preview?: { signal?: AbortSignal }
): Promise<ProductPicture> {
  return queuePicture(
    async () => {
      const loaded = photo && picture.layout === 'photo' ? await photo() : null;
      assertWanted(preview?.signal);
      return renderReviewPicture({ ...picture, photo: loaded });
    },
    { isPreview: preview !== undefined, signal: preview?.signal }
  );
}

/** Where a pin leads: the client's own shop, when we know it. */
async function pinLink(scope: ClientScope): Promise<string | undefined> {
  const store = await findStore(scope);
  return store?.primaryUrl?.startsWith('https://') ? store.primaryUrl : undefined;
}

async function save(
  gc: GrowthClient,
  body: SaveReviewCardBody,
  reader: Reader
): Promise<SaveReviewCardResult> {
  const { scope, organizationId, customerId } = gc;
  if (body.date && Date.parse(body.date) < Date.now()) {
    throw new HttpError(400, 'Pick a date and time in the future');
  }
  const [channels, { text, source }, photo, brand] = await Promise.all([
    loadChannels(scope, body.channels),
    loadWords(gc, body, reader),
    findPhoto(scope, body.photoId),
    brandOf(gc),
  ]);
  const { firstName, rating, language, layout, look } = body;
  const facts = { firstName, source, rating, language };
  const alt = reviewAlt(text, facts);
  const link = channels.pin.length > 0 ? await pinLink(scope) : undefined;
  const pin: PinterestOptions = {
    title: cutTo(`${reviewerName(facts)}: ${reviewSourceLine(facts)}`, PINTEREST_TITLE_MAX_LENGTH),
    altText: cutTo(alt, PINTEREST_ALT_TEXT_MAX_LENGTH),
    ...(link ? { link } : {}),
  };

  const claim = claimWarning(text);
  const warnings = new Set<string>(claim ? [claim] : []);
  const mediaIds: string[] = [];
  const drafts: SavedProductDraft[] = [];
  let cardId: string;
  try {
    for (const format of PICTURE_FORMATS) {
      if (channels[format].length === 0) continue;
      const picture = await draw({ ...facts, text, layout, look, format, brand }, photo);
      picture.warnings.forEach((warning) => warnings.add(warning));
      const mediaId = await storePicture(scope, {
        data: picture.data,
        // No name in it: a file name can be seen by whoever gets the file.
        fileName: `review-${layout}-${format}.jpg`,
        format,
        alt,
      });
      mediaIds.push(mediaId);
      drafts.push(
        await saveDraft(scope, {
          format,
          channels: channels[format],
          // Nobody sees the text of a story; in the Calendar it tells which review it is.
          text: format === 'story' ? alt : body.caption,
          mediaIds: [mediaId],
          date: body.date,
          pin,
          before: drafts,
        })
      );
    }
    ({ id: cardId } = await prisma.socialReviewCard.create({
      data: {
        organizationId,
        customerId,
        text,
        firstName,
        source,
        rating,
        consentBy: reader.userId,
        consentAt: new Date(),
        consentNote: body.consentNote,
        inboxMessageId: body.inboxMessageId ?? null,
        postGroups: drafts.map(({ group }) => group),
      },
      select: { id: true },
    }));
  } catch (error) {
    // No drafts without the proof, and nothing twice after a second try.
    await undoDrafts(scope, drafts, mediaIds);
    throw error;
  }
  await logAudit({
    action: 'review_card.create',
    targetType: 'review_card',
    targetId: cardId,
    metadata: { customerId, source, drafts: drafts.length },
  });
  return { cardId, drafts, warnings: [...warnings] };
}

const QR_FILES: Record<QrQuery['kind'], (query: QrQuery) => string> = {
  svg: () => 'google-review-qr.svg',
  png: ({ size }) => `google-review-qr-${size}.png`,
  card: ({ language }) => `google-review-card-a6-${language}.png`,
};

export const reviewCardService = {
  async overview(gc: GrowthClient): Promise<ReviewCardsResponse> {
    const { organizationId, customerId } = gc;
    const [rows, settings, kit] = await Promise.all([
      prisma.socialReviewCard.findMany({
        where: { organizationId, customerId },
        orderBy: { createdAt: 'desc' },
        take: CARDS,
      }),
      prisma.socialGrowthSettings.findFirst({
        where: { organizationId, customerId },
        select: { googleReviewUrl: true },
      }),
      brandKitService.get(gc.scope),
    ]);
    const users = await prisma.user.findMany({
      where: { organizationId, id: { in: [...new Set(rows.map((row) => row.consentBy))] } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((user) => [user.id, user.name]));
    return {
      cards: rows.map((row) => ({
        id: row.id,
        text: row.text,
        firstName: row.firstName,
        source: sourceOf(row.source),
        rating: row.rating,
        consentAt: row.consentAt.toISOString(),
        consentBy: names.get(row.consentBy) ?? null,
        consentNote: row.consentNote,
        drafts: Array.isArray(row.postGroups) ? row.postGroups.length : 0,
        createdAt: row.createdAt.toISOString(),
      })),
      reviewUrl: settings?.googleReviewUrl ?? null,
      language: captionLanguageOf(kit.languages),
      brandReady: Boolean(kit.logo_url.trim() && kit.primary_colour.trim()),
    };
  },

  /** Comments and messages from chats that are labelled as praise, the newest first. */
  async praise(gc: GrowthClient): Promise<PraiseItem[]> {
    const where = customerMessages(gc);
    const rows = await prisma.socialInboxMessage.findMany({
      where: {
        ...where,
        thread: {
          ...where.thread,
          OR: [{ aiLabel: PRAISE_LABEL }, { labels: { some: { label: PRAISE_LABEL } } }],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: PRAISE,
      select: {
        id: true,
        body: true,
        kind: true,
        createdAt: true,
        thread: { select: { platform: true, kind: true, contactName: true } },
      },
    });
    return rows.flatMap(({ id, body, kind, createdAt, thread }) => {
      const text = normaliseReview(body);
      // "[Photo] https://…" and "ok" are no reviews.
      if (text.startsWith('[') || !/\p{L}[\p{L}\p{M}]*\s+\p{L}/u.test(text)) return [];
      return [
        {
          id,
          text,
          firstName: firstNameOf(thread.contactName ?? ''),
          source: sourceOf(thread.platform),
          // An old row does not say what it is. Then it counts as private, which asks for more care.
          isPrivate: (kind ?? thread.kind) !== 'comment',
          date: createdAt.toISOString(),
        },
      ];
    });
  },

  /** One picture to look at. Nothing is saved, and nothing is drawn once `signal` is cancelled. */
  async preview(
    gc: GrowthClient,
    body: ReviewPreviewBody,
    reader: Reader,
    signal?: AbortSignal
  ): Promise<ProductPicture> {
    const [{ text, source }, photo, brand] = await Promise.all([
      loadWords(gc, body, reader),
      findPhoto(gc.scope, body.photoId),
      previewBrand(`${gc.organizationId} ${gc.customerId}`, () => brandOf(gc)),
    ]);
    assertWanted(signal);
    const { firstName, rating, language, layout, look, format } = body;
    const facts = { firstName, source, rating, language };
    return draw({ ...facts, text, layout, look, format, brand }, photo, { signal });
  },

  /** Drafts only: nothing here is scheduled, published or sent to anybody. */
  saveDrafts(
    gc: GrowthClient,
    body: SaveReviewCardBody,
    reader: Reader
  ): Promise<SaveReviewCardResult> {
    return once('review-card', gc.scope, body, () => save(gc, body, reader));
  },

  /** Deletes the words and the proof of consent. The posts stay in the Calendar. */
  async remove({ organizationId, customerId }: GrowthClient, id: string): Promise<void> {
    const { count } = await prisma.socialReviewCard.deleteMany({
      where: { id, organizationId, customerId },
    });
    if (count === 0) throw new HttpError(404, 'This card is no longer there.');
    await logAudit({
      action: 'review_card.delete',
      targetType: 'review_card',
      targetId: id,
      metadata: { customerId },
    });
  },

  async setLink(
    { organizationId, customerId }: GrowthClient,
    link: string
  ): Promise<{ reviewUrl: string | null }> {
    let reviewUrl: string | null = null;
    if (link) {
      const parsed = parseReviewLink(link);
      if ('problem' in parsed) throw new HttpError(400, parsed.problem);
      reviewUrl = parsed.url;
    }
    await prisma.socialGrowthSettings.upsert({
      where: { customerId },
      update: { googleReviewUrl: reviewUrl },
      create: { organizationId, customerId, googleReviewUrl: reviewUrl },
    });
    return { reviewUrl };
  },

  /** The QR code of the client's review link, alone or on a card to print. */
  async qr(
    gc: GrowthClient,
    query: QrQuery
  ): Promise<{ body: Buffer | string; type: string; fileName: string }> {
    const settings = await prisma.socialGrowthSettings.findFirst({
      where: { organizationId: gc.organizationId, customerId: gc.customerId },
      select: { googleReviewUrl: true },
    });
    const url = settings?.googleReviewUrl;
    if (!url) throw new HttpError(404, 'Save the review link first.');
    const fileName = QR_FILES[query.kind](query);
    if (query.kind === 'svg') return { body: qrSvg(url), type: 'image/svg+xml', fileName };
    const body =
      query.kind === 'png'
        ? await qrPng(url, query.size)
        : await brandOf(gc).then((brand) =>
            queuePicture(() => qrCardPng(url, { brand, language: query.language }), {
              isPreview: true,
            })
          );
    return { body, type: 'image/png', fileName };
  },
};
