import type { MessageKind, MessageLanguage, MessageValues } from '../config/creator-messages';
import { DELIVERABLE_KINDS, type DeliverableKind } from '../config/creators';
import type { CreatorCollab } from '../types/creators';
import { formatMoneyParts } from './money-parts';

const KINDS: Record<
  MessageLanguage,
  Record<Exclude<DeliverableKind, 'other'>, [one: string, many: string]>
> = {
  en: {
    reel: ['reel', 'reels'],
    post: ['post', 'posts'],
    story: ['story', 'stories'],
    video: ['video', 'videos'],
  },
  hi: {
    reel: ['रील', 'रील'],
    post: ['पोस्ट', 'पोस्ट'],
    story: ['स्टोरी', 'स्टोरी'],
    video: ['वीडियो', 'वीडियो'],
  },
  hinglish: {
    reel: ['reel', 'reels'],
    post: ['post', 'posts'],
    story: ['story', 'stories'],
    video: ['video', 'videos'],
  },
};
const COMMISSION: Record<MessageLanguage, string> = {
  en: 'commission on tracked orders',
  hi: 'कमीशन, आपके कोड या लिंक के ऑर्डर पर',
  hinglish: 'commission, aapke code ya link ke orders par',
};
const PRODUCT: Record<MessageLanguage, (worth: string) => string> = {
  en: (worth) => `the product, worth ${worth}`,
  hi: (worth) => `प्रोडक्ट, कीमत ${worth}`,
  hinglish: (worth) => `product, keemat ${worth}`,
};
const GIFT: Record<MessageLanguage, string> = {
  en: 'the product as a gift',
  hi: 'प्रोडक्ट, गिफ़्ट के तौर पर',
  hinglish: 'product, gift ke taur par',
};

/** What the messages say about this collaboration, in their language; null where it is not known. */
export function messageValues(
  collab: CreatorCollab,
  {
    kind,
    language,
    brand,
    currency,
  }: { kind: MessageKind; language: MessageLanguage; brand: string; currency: string }
): MessageValues {
  const money = (amount: number) => formatMoneyParts([{ currency, amount }]);
  // A reminder is only about what is still to come.
  const rows = collab.deliverables.filter((row) => kind !== 'content' || row.status === 'due');
  const deliverables = DELIVERABLE_KINDS.flatMap(({ id }) => {
    const n = rows.filter((row) => row.kind === id).length;
    return n && id !== 'other' ? [`${n} ${KINDS[language][id][n === 1 ? 0 : 1]}`] : [];
  });
  const offer = [
    collab.feeAmount ? money(collab.feeAmount) : null,
    collab.commissionPercent ? `${collab.commissionPercent}% ${COMMISSION[language]}` : null,
    collab.productValue ? PRODUCT[language](money(collab.productValue)) : null,
    collab.dealType === 'gifted' && !collab.productValue ? GIFT[language] : null,
  ].filter(Boolean);
  const due = rows
    .flatMap((row) => (row.status === 'due' && row.dueDate ? [row.dueDate] : []))
    .sort()[0];
  return {
    creator: collab.creator.name,
    brand,
    deliverables: deliverables.join(', ') || null,
    offer: offer.join(' + ') || null,
    dueDate: due
      ? new Date(`${due}T12:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
          ...{ day: 'numeric', month: 'long', timeZone: 'UTC' },
        })
      : null,
    code: collab.codes.map((row) => row.code).join(', ') || null,
    link: collab.link?.shortUrl ?? null,
  };
}
