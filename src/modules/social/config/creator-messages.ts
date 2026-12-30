/**
 * Texts to copy for a creator. Nothing is sent from here. What is not known yet stays as [brackets]
 * for the person who sends it. Hindi and Hinglish are worded so that they fit any reader.
 */

export const MESSAGE_LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'hinglish', label: 'Hinglish' },
] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number]['value'];

export const MESSAGE_KINDS = [
  { id: 'first', label: 'First contact' },
  { id: 'terms', label: 'Terms' },
  { id: 'sent', label: 'Product sent' },
  { id: 'content', label: 'Content reminder' },
  { id: 'label', label: 'Label reminder' },
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number]['id'];

export interface MessageValues {
  creator: string;
  brand: string;
  /** e.g. "1 reel, 2 stories"; each with its date in brackets when the dates differ. */
  deliverables: string | null;
  /** One line per kind and date, e.g. "- 2 stories: 4 January". */
  plan: string | null;
  /** What the creator gets, e.g. "₹8,000" */
  offer: string | null;
  /** The one date of everything in `deliverables`. */
  dueDate: string | null;
  /** The dates differ, so they are in `deliverables` already. */
  hasOwnDates: boolean;
  code: string | null;
  link: string | null;
}

/** What stands there while a value is missing. */
const MISSING: Record<
  MessageLanguage,
  Record<Exclude<keyof MessageValues, 'creator' | 'brand' | 'hasOwnDates'>, string>
> = {
  en: {
    deliverables: '[what they make]',
    plan: '- [what they make]: [date]',
    offer: '[what they get]',
    dueDate: '[date]',
    code: '[coupon code]',
    link: '[link]',
  },
  hi: {
    deliverables: '[क्या बनाना है]',
    plan: '- [क्या बनाना है]: [तारीख]',
    offer: '[बदले में क्या मिलेगा]',
    dueDate: '[तारीख]',
    code: '[कूपन कोड]',
    link: '[लिंक]',
  },
  hinglish: {
    deliverables: '[kya banana hai]',
    plan: '- [kya banana hai]: [date]',
    offer: '[badle mein kya milega]',
    dueDate: '[date]',
    code: '[coupon code]',
    link: '[link]',
  },
};

const TEXTS: Record<MessageLanguage, Record<MessageKind, string>> = {
  en: {
    first: `Hi {creator}, this is the team at {brand}. We enjoy your content and think our products would suit your audience.

Would you be open to working with us? If yes, please share your rates and the best way to reach you. If it is not for you, that is completely fine.`,
    terms: `Hi {creator}, thank you for saying yes! Here is what we have understood:

What you make, and when:
{plan}
What you get: {offer}

Please add a clear label to the post, such as #ad or Instagram's Paid partnership. If all of this is right, just reply "Agreed". If you would like to change something, tell us.`,
    sent: `Hi {creator}, your parcel from {brand} is on its way. Tracking: [tracking link]

Your code for followers: {code}
Your link: {link}

Please tell us when it arrives, and if anything is damaged or missing.`,
    content: `Hi {creator}, a friendly reminder about {deliverables} for {brand}.{planned}

How is it going? If you need more time or any details from us, just let us know.`,
    label: `Hi {creator}, thank you for the lovely post! One small request: we could not find an ad label on it.

Paid, gifted or commission posts need a clear one in India. Could you please add #ad at the start of the caption, or turn on Instagram's Paid partnership label? Thank you!`,
  },
  hi: {
    first: `नमस्ते {creator}, हम {brand} की टीम से हैं। आपका कंटेंट हमें बहुत पसंद है और हमें लगता है कि हमारे प्रोडक्ट आपके फ़ॉलोअर्स को अच्छे लगेंगे।

क्या हमारे साथ काम करना आपको अच्छा लगेगा? अगर हाँ, तो कृपया अपने रेट और संपर्क का सबसे अच्छा तरीका बताइए। अगर अभी संभव न हो, तो भी कोई बात नहीं।`,
    terms: `नमस्ते {creator}, हाँ कहने के लिए धन्यवाद! हमारी समझ से बात यह हुई है, कृपया देख लीजिए:

आपको क्या बनाना है और कब तक:
{plan}
आपको मिलेगा: {offer}

कृपया पोस्ट पर साफ़ लेबल लगाइए, जैसे #ad या Instagram का Paid partnership। अगर सब ठीक है, तो बस "मंज़ूर है" लिख दीजिए। कुछ बदलना हो, तो हमें बताइए।`,
    sent: `नमस्ते {creator}, {brand} से आपका पार्सल निकल चुका है। ट्रैकिंग: [ट्रैकिंग लिंक]

फ़ॉलोअर्स के लिए आपका कोड: {code}
आपका लिंक: {link}

पार्सल मिलने पर कृपया हमें बताइए। कुछ टूटा हो या कम हो, तो वह भी बताइए।`,
    content: `नमस्ते {creator}, {brand} के लिए {deliverables} के बारे में एक छोटा सा रिमाइंडर है।{planned}

काम कैसा चल रहा है? अगर थोड़ा और समय या कोई जानकारी चाहिए, तो बस हमें बताइए।`,
    label: `नमस्ते {creator}, इतनी सुंदर पोस्ट के लिए धन्यवाद! एक छोटा सा अनुरोध है: हमें उस पर विज्ञापन का लेबल नहीं दिखा।

भारत में पेड, गिफ़्टेड या कमीशन वाली पोस्ट पर साफ़ लेबल ज़रूरी है। क्या कैप्शन की शुरुआत में #ad जोड़ना, या Instagram का Paid partnership लेबल चालू करना हो पाएगा? धन्यवाद!`,
  },
  hinglish: {
    first: `Hi {creator}, hum {brand} ki team se hain. Aapka content humein bahut pasand hai aur lagta hai ki hamare products aapke followers ko achhe lagenge.

Kya hamare saath kaam karna aapko achha lagega? Agar haan, to please apne rates aur contact ka sabse achha tareeka bata dijiye. Agar abhi possible na ho, to bhi koi baat nahi.`,
    terms: `Hi {creator}, haan kehne ke liye thank you! Hamari samajh se baat yeh hui hai, please dekh lijiye:

Aapko kya banana hai aur kab tak:
{plan}
Aapko milega: {offer}

Please post par saaf label lagaiye, jaise #ad ya Instagram ka Paid partnership. Agar sab theek hai, to bas "Agreed" reply kar dijiye. Kuch badalna ho, to humein bataiye.`,
    sent: `Hi {creator}, {brand} se aapka parcel nikal chuka hai. Tracking: [tracking link]

Followers ke liye aapka code: {code}
Aapka link: {link}

Parcel milne par please humein bataiye. Kuch toota ho ya kam ho, to woh bhi bataiye.`,
    content: `Hi {creator}, {brand} ke liye {deliverables} ke baare mein ek chhota sa reminder hai.{planned}

Kaam kaisa chal raha hai? Agar thoda aur time ya koi detail chahiye, to bas bata dijiye.`,
    label: `Hi {creator}, itni sundar post ke liye thank you! Ek chhoti si request hai: humein us par ad ka label nahi dikha.

India mein paid, gifted ya commission wali post par saaf label zaroori hai. Kya caption ki shuruaat mein #ad jodna, ya Instagram ka Paid partnership label on karna ho paayega? Thank you!`,
  },
};

/** In the reminder, when one date holds for all of it. */
const PLANNED: Record<MessageLanguage, string> = {
  en: ' We had planned it for {dueDate}.',
  hi: ' इसके लिए {dueDate} की तारीख सोची थी।',
  hinglish: ' Iske liye {dueDate} ki date sochi thi.',
};

export function creatorMessage(
  kind: MessageKind,
  language: MessageLanguage,
  values: MessageValues
): string {
  const { hasOwnDates, ...known } = values;
  return TEXTS[language][kind]
    .replace('{planned}', hasOwnDates ? '' : PLANNED[language])
    .replace(
      /\{(\w+)\}/g,
      (whole, key: string) =>
        known[key as keyof typeof known] ||
        MISSING[language][key as keyof (typeof MISSING)['en']] ||
        whole
    );
}

/** There is still something for the sender to fill in. */
export const hasGaps = (text: string) => /\[[^\]]+\]/.test(text);
