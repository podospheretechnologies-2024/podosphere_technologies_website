/*
 * Hindi letters to the English letters people type in chats ("मेरा काम" → "mera kaam"), because
 * speech recognition writes Hindi in Hindi letters. Rules plus a list of the words that everybody
 * spells differently from the rules. Meant as a first draft that people can still edit.
 */
const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  ळ: 'l',
};
const NUKTA: Record<string, string> = {
  क: 'q',
  ख: 'kh',
  ग: 'g',
  ज: 'z',
  ड: 'd',
  ढ: 'dh',
  फ: 'f',
  य: 'y',
};
const SIGNS: Record<string, string> = {
  'ा': 'aa',
  'ि': 'i',
  'ी': 'ee',
  'ु': 'u',
  'ू': 'oo',
  'ृ': 'ri',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ॉ': 'o',
  'ॅ': 'e',
  'ॆ': 'e',
  'ॊ': 'o',
};
const VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऑ: 'o',
  ऍ: 'e',
};
const HALANT = '्';
const NUKTA_SIGN = '़';
const NASAL = new Set(['ं', 'ँ']);

const WORDS: Record<string, string> = {
  में: 'mein',
  नहीं: 'nahi',
  यह: 'yeh',
  ये: 'yeh',
  वह: 'woh',
  वो: 'woh',
  हूँ: 'hoon',
  हूं: 'hoon',
  आपका: 'aapka',
  आपकी: 'aapki',
  आपके: 'aapke',
  आपको: 'aapko',
  आपने: 'aapne',
  आपसे: 'aapse',
  अपना: 'apna',
  अपनी: 'apni',
  अपने: 'apne',
  कुछ: 'kuch',
  अच्छा: 'accha',
  अच्छी: 'acchi',
  अच्छे: 'acche',
  पैसा: 'paisa',
  पैसे: 'paise',
  रुपये: 'rupaye',
  रुपए: 'rupaye',
  हमारा: 'hamara',
  हमारी: 'hamari',
  हमारे: 'hamare',
  ज़्यादा: 'zyada',
  ज्यादा: 'zyada',
  ज़रूरी: 'zaroori',
  जरूरी: 'zaroori',
  ज़रूर: 'zaroor',
  जरूर: 'zaroor',
  बढ़ाना: 'badhana',
  चाहिए: 'chahiye',
  कीजिए: 'kijiye',
  करिए: 'kariye',
  लिए: 'liye',
  दीजिए: 'dijiye',
  साथ: 'saath',
  फिर: 'phir',
  क्यों: 'kyun',
  क्योंकि: 'kyunki',
  तो: 'to',
  जो: 'jo',
  हाँ: 'haan',
  हां: 'haan',
  छोटा: 'chhota',
  छह: 'chhe',
  दुनिया: 'duniya',
  जयपुर: 'Jaipur',
  गाँव: 'gaon',
  गांव: 'gaon',
  तरीका: 'tareeka',
  तरीके: 'tareeke',
  शुरू: 'shuru',
  शुरु: 'shuru',
  भारत: 'Bharat',
  इंडिया: 'India',
  // English words that speech recognition writes in Hindi letters.
  मार्केटिंग: 'marketing',
  डिजिटल: 'digital',
  वेबसाइट: 'website',
  बिज़नेस: 'business',
  बिजनेस: 'business',
  ऑनलाइन: 'online',
  ऑफलाइन: 'offline',
  सोशल: 'social',
  मीडिया: 'media',
  इंस्टाग्राम: 'Instagram',
  फेसबुक: 'Facebook',
  गूगल: 'Google',
  यूट्यूब: 'YouTube',
  व्हाट्सएप: 'WhatsApp',
  व्हाट्सऐप: 'WhatsApp',
  शॉपिफाई: 'Shopify',
  अमेज़न: 'Amazon',
  अमेजन: 'Amazon',
  फ्लिपकार्ट: 'Flipkart',
  ब्लिंकिट: 'Blinkit',
  ऐड: 'ad',
  एड: 'ad',
  ऐड्स: 'ads',
  एड्स: 'ads',
  सेल: 'sale',
  सेल्स: 'sales',
  लीड: 'lead',
  लीड्स: 'leads',
  ब्रांड: 'brand',
  ब्रैंड: 'brand',
  कंपनी: 'company',
  क्लाइंट: 'client',
  कस्टमर: 'customer',
  कस्टमर्स: 'customers',
  प्रोडक्ट: 'product',
  प्रोडक्ट्स: 'products',
  ऑर्डर: 'order',
  ऑर्डर्स: 'orders',
  ऑफर: 'offer',
  डिस्काउंट: 'discount',
  फ्री: 'free',
  प्लान: 'plan',
  बजट: 'budget',
  पोस्ट: 'post',
  रील: 'reel',
  रील्स: 'reels',
  वीडियो: 'video',
  फोटो: 'photo',
  कंटेंट: 'content',
  टीम: 'team',
  लिंक: 'link',
  क्लिक: 'click',
  बायो: 'bio',
  कॉल: 'call',
  मैसेज: 'message',
  ईमेल: 'email',
  फॉलो: 'follow',
  लाइक: 'like',
  शेयर: 'share',
  कमेंट: 'comment',
  स्टोर: 'store',
  ऐप: 'app',
  एप: 'app',
  मोबाइल: 'mobile',
  फोन: 'phone',
  डिज़ाइन: 'design',
  डिजाइन: 'design',
  रिपोर्ट: 'report',
  डेटा: 'data',
  डाटा: 'data',
  रिज़ल्ट: 'result',
  रिजल्ट: 'result',
  ग्रोथ: 'growth',
  टाइम: 'time',
  डे: 'day',
  न्यू: 'new',
  ईयर: 'year',
  बेस्ट: 'best',
  सर्विस: 'service',
  सर्विसेज: 'services',
  एजेंसी: 'agency',
  स्टार्ट: 'start',
  स्टार्टअप: 'startup',
  प्रॉफिट: 'profit',
  ट्रैफिक: 'traffic',
  सिस्टम: 'system',
  परफॉर्मेंस: 'performance',
  स्ट्रेटजी: 'strategy',
  ट्रेंड: 'trend',
};

interface Part {
  consonant: string;
  /** The vowel after it; null while it is the unwritten "a", '' when there is none. */
  vowel: string | null;
  nasal: boolean;
}

function toParts(word: string): Part[] {
  const parts: Part[] = [];
  const letters = [...word];
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i];
    const last = parts.at(-1);
    if (letter === 'ञ' && last?.consonant === 'j' && last.vowel === '') {
      // ज्ञ is said "gy": vigyapan, gyaan.
      last.consonant = 'g';
      parts.push({ consonant: 'y', vowel: null, nasal: false });
    } else if (CONSONANTS[letter]) {
      const dotted = letters[i + 1] === NUKTA_SIGN;
      if (dotted) i++;
      parts.push({
        consonant: (dotted && NUKTA[letter]) || CONSONANTS[letter],
        vowel: null,
        nasal: false,
      });
    } else if (VOWELS[letter]) {
      parts.push({ consonant: '', vowel: VOWELS[letter], nasal: false });
    } else if (last && SIGNS[letter]) {
      last.vowel = SIGNS[letter];
    } else if (last && letter === HALANT) {
      last.vowel = '';
    } else if (last && NASAL.has(letter)) {
      last.nasal = true;
    }
  }
  return parts;
}

function romanWord(word: string): string {
  const parts = toParts(word);
  if (parts.length === 0) return word;
  // The unwritten "a" is silent at the end of a word …
  const last = parts.at(-1)!;
  if (parts.length > 1 && last.vowel === null && !last.nasal) last.vowel = '';
  // … and between two spoken syllables: "करना" is karna.
  for (let i = parts.length - 2; i > 0; i--) {
    if (
      parts[i].vowel === null &&
      !parts[i].nasal &&
      parts[i - 1].vowel !== '' &&
      parts[i + 1].vowel !== ''
    ) {
      parts[i].vowel = '';
    }
  }
  const syllables = parts.filter((part) => part.vowel !== '').length;
  return parts
    .map(({ consonant, vowel, nasal }, index) => {
      const final = index === parts.length - 1;
      let sound = vowel ?? 'a';
      // Long vowels are only written double in short words: kaam, theek, but pani, nahi.
      if (sound.length === 2 && sound[0] === sound[1] && (syllables > 1 || final)) {
        sound = { aa: 'a', ee: 'i', oo: 'u' }[sound] ?? sound;
      }
      const head = consonant === 'v' && vowel === 'aa' ? 'w' : consonant;
      const next = parts[index + 1]?.consonant ?? '';
      return `${head}${sound}${nasal ? (/^[pbm]/.test(next) ? 'm' : 'n') : ''}`;
    })
    .join('');
}

/** Other letters, numbers and signs stay as they are. */
export function toHinglish(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/।/g, '.')
    .replace(/[\u0900-\u0963\u0970-\u097F]+/g, (word) => DICTIONARY.get(word) ?? romanWord(word));
}

const DICTIONARY = new Map(
  Object.entries(WORDS).map(([hindi, roman]) => [hindi.normalize('NFD'), roman])
);
