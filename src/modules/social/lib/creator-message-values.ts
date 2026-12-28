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
/** The desk only knows that it is something else, so the sender has to say what. */
const OTHER: Record<MessageLanguage, string> = {
  en: '[what else they make]',
  hi: '[और क्या बनाना है]',
  hinglish: '[aur kya banana hai]',
};
const NO_DATE: Record<MessageLanguage, string> = {
  en: '[date]',
  hi: '[तारीख]',
  hinglish: '[date]',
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
  const dayText = (day: string | null) =>
    day
      ? new Date(`${day}T12:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
          ...{ day: 'numeric', month: 'long', timeZone: 'UTC' },
        })
      : NO_DATE[language];
  /** "2 stories"; every other item is a gap of its own. */
  const kindsOf = (list: typeof rows) =>
    DELIVERABLE_KINDS.flatMap(({ id }) => {
      const n = list.filter((row) => row.kind === id).length;
      if (id === 'other') return Array.from({ length: n }, () => OTHER[language]);
      return n ? [`${n} ${KINDS[language][id][n === 1 ? 0 : 1]}`] : [];
    });
  const dates = new Set(rows.map((row) => row.dueDate));
  // The nearest date first, what has none last.
  const byDate = [...dates]
    .sort((a, b) => (a ?? '9').localeCompare(b ?? '9'))
    .flatMap((day) =>
      kindsOf(rows.filter((row) => row.dueDate === day)).map((what) => ({ what, day }))
    );
  const hasOwnDates = dates.size > 1;
  const offer = [
    collab.feeAmount ? money(collab.feeAmount) : null,
    collab.commissionPercent ? `${collab.commissionPercent}% ${COMMISSION[language]}` : null,
    collab.productValue ? PRODUCT[language](money(collab.productValue)) : null,
    collab.dealType === 'gifted' && !collab.productValue ? GIFT[language] : null,
  ].filter(Boolean);
  const [onlyDate] = dates;
  return {
    creator: collab.creator.name,
    brand,
    deliverables:
      (hasOwnDates
        ? byDate.map(({ what, day }) => `${what} (${dayText(day)})`)
        : kindsOf(rows)
      ).join(', ') || null,
    plan: byDate.map(({ what, day }) => `- ${what}: ${dayText(day)}`).join('\n') || null,
    offer: offer.join(' + ') || null,
    dueDate: !hasOwnDates && onlyDate ? dayText(onlyDate) : null,
    hasOwnDates,
    code: collab.codes.map((row) => row.code).join(', ') || null,
    link: collab.link?.shortUrl ?? null,
  };
}
