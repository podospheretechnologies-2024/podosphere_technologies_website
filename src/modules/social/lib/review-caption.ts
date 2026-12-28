import type { CaptionLanguage } from '../config/product-post';
import { MAX_STARS, type ReviewSource } from '../config/review-card';

/**
 * The words around a review, without AI. They only thank the customer: nothing here may praise the
 * brand, or say more about the review than what is known.
 */
interface Words {
  source: Record<ReviewSource, string>;
  rating: (rating: number) => string;
  nobody: string;
  caption: (name: string) => string;
}

const WORDS: Record<CaptionLanguage, Words> = {
  english: {
    source: {
      google: 'Google review',
      shopify: 'Review in our online store',
      instagram: 'Shared on Instagram',
      facebook: 'Shared on Facebook',
      whatsapp: 'Shared on WhatsApp',
      other: 'Customer review',
    },
    rating: (rating) => `${rating} of ${MAX_STARS}`,
    nobody: 'A customer',
    caption: (name) =>
      `Thank you for sharing your experience with us${name ? `, ${name}` : ''}.\n\nHave you tried us too? Tell us in the comments how it went.`,
  },
  hindi: {
    source: {
      google: 'Google रिव्यू',
      shopify: 'हमारे ऑनलाइन स्टोर का रिव्यू',
      instagram: 'Instagram पर बताया',
      facebook: 'Facebook पर बताया',
      whatsapp: 'WhatsApp पर बताया',
      other: 'ग्राहक का रिव्यू',
    },
    rating: (rating) => `${MAX_STARS} में से ${rating}`,
    nobody: 'एक ग्राहक',
    caption: (name) =>
      `अपना अनुभव हमारे साथ बाँटने के लिए धन्यवाद${name ? `, ${name} जी` : ''}।\n\nआपका अनुभव कैसा रहा? कमेंट में बताइए।`,
  },
  hinglish: {
    source: {
      google: 'Google review',
      shopify: 'Hamare online store ka review',
      instagram: 'Instagram par bataya',
      facebook: 'Facebook par bataya',
      whatsapp: 'WhatsApp par bataya',
      other: 'Customer ka review',
    },
    rating: (rating) => `${MAX_STARS} mein se ${rating}`,
    nobody: 'Ek customer',
    caption: (name) =>
      `Apna experience share karne ke liye thank you${name ? `, ${name} ji` : ''}.\n\nAapka experience kaisa raha? Comments mein bataiye.`,
  },
};

export interface ReviewFacts {
  firstName: string;
  source: ReviewSource;
  /** Null when the customer gave none; it is then not mentioned either. */
  rating: number | null;
  language: CaptionLanguage;
}

/** "Google review, 5 of 5" */
export function reviewSourceLine({ source, rating, language }: Omit<ReviewFacts, 'firstName'>) {
  const words = WORDS[language];
  return rating ? `${words.source[source]}, ${words.rating(rating)}` : words.source[source];
}

export const reviewerName = ({
  firstName,
  language,
}: Pick<ReviewFacts, 'firstName' | 'language'>) => firstName || WORDS[language].nobody;

export const reviewCaption = ({
  firstName,
  language,
}: Pick<ReviewFacts, 'firstName' | 'language'>) => WORDS[language].caption(firstName);

export const reviewAlt = (text: string, facts: ReviewFacts) =>
  `“${text}” ${reviewerName(facts)}. ${reviewSourceLine(facts)}.`;
