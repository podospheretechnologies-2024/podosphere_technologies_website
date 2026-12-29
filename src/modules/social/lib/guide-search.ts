/**
 * Finds entries of the guide for what a person types: English, Hinglish or Hindi, short or long,
 * with typing mistakes. Runs in the browser with every letter, so no request and no AI.
 */
import { guidePlace } from '../config/guide';
import type { GuideEntry } from '../types/guide';

/** Words that say nothing about what is asked. */
const STOP_WORDS = new Set(
  `a an and any are at be can could do does for from get give go have help how i if in is it its me my need
  of on or our please should so some that the their them then there they this to us want was we what when
  where which who why will with would you your
  kaise kese kaisey kesey karni karo karu karun karoon karna karne kare karen karein karo krna krna kru kro kr kar
  karta karte karwana karwaye kiya kia hai hain h he ho hona hota hoti hote hoga tha the thi raha rahi rahe rha
  rhi kya kyu kyun kyon ka ki ke ko k se sey mein me main mai mere mera meri mujhe mjhe hum hume hame hamara
  hamare apna apne apni aur ya par pe pr kaha kahan kha kidhar yaha yahan waha jab tab to toh bhi hi na ne
  chahiye chaiye chahie wala wale wali ek koi kuch bahut zaroori urgent gaya gaye gayi gya aaj kal today tomorrow subah shaam raat baje dopahar jaye jaaye jata jati hua hui hue sakta sakte
  sakti sakti hu hoon hun le lu lun liye batao bata bataye plz pls bhai sir ji de du dun dena option button page
  कैसे करूं करूँ करें करे करना करते कर है हैं हो होता होती का की के को से में मैं मेरा मेरे मेरी मुझे हम हमारा
  अपना अपने और या पर कहां कहाँ क्या क्यों क्यूं यह ये वह एक बहुत गया गए गई आज कल कोई कुछ चाहिए वाला वाले लिए दें दे देना जाए
  रहा रही रहे भी ही तो जी`
    .split(/\s+/)
    .filter(Boolean)
);

/** Words with the same meaning here. The first one stands for all of them. */
const SAME_WORDS = `
  add added adding jodna jodu jodo jode joden jodne jodein dalna dalne daalna dalu daalu dale daale dalo daalo daalein bharna bharu bharo bhare bharein lagana lagau lagaye lagaana lagayein insert जोड़ना जोड़ें जोड़ूं जोड़े डालना डालें डालूं लगाना लगाएं
  create make banana banao banaye banau banaana banayein banata banani banaani bnana bnao new naya nayi naye write likhna likho likhu likhwana generate बनाना बनाएं बनाऊं बनाये नया नई लिखना लिखें
  send bhejna bheju bhejo bheje bhejein bhejne bhejni bejna beju भेजना भेजें भेजूं भेजे
  see show view dekhna dekhu dekho dekhe dekhein dikhao dikhana dikhega dikhe dikhta find dhundhna देखना देखें देखूं दिखाओ दिखे ढूंढना
  change edit badalna badlo badlu badle badlein badalne update modify बदलना बदलें बदलूं एडिट अपडेट
  delete remove hatana hatao hatau hataye hatayein nikalna mitana डिलीट हटाना हटाएं हटाओ
  connect link integrate conect connct kanect कनेक्ट लिंक
  reconnect dobara expire expired disconnect disconnected दोबारा डिस्कनेक्ट
  schedule shedule sedule schdule shedul scheduling शेड्यूल शिड्यूल
  post posts posting publish पोस्ट पोस्टिंग
  reel reels rel रील रील्स
  video videos vdo vedio clip वीडियो विडियो
  picture photo photos pic pics image images poster foto creative फोटो फ़ोटो तस्वीर इमेज पोस्टर
  instagram insta ig instagrm instragram इंस्टाग्राम इंस्टा
  facebook fb फेसबुक
  whatsapp watsapp whatsap wa watsup whatsaap whtsapp व्हाट्सएप व्हाट्सऐप वाट्सएप व्हाट्सप्प
  client clients customer customers cleint clint grahak brand brands क्लाइंट क्लाइंट्स ग्राहक ब्रांड
  team member members staff employee employees teammate karmchari टीम मेंबर कर्मचारी स्टाफ
  invite invitation bulana इनवाइट
  rights right permission permissions access role अधिकार परमिशन एक्सेस
  login signin password id लॉगिन पासवर्ड
  logout signout लॉगआउट
  reply answer respond jawab javab jwab रिप्लाई जवाब उत्तर
  message messages msg dm sms मैसेज संदेश
  comment comments कमेंट कमेंट्स
  auto automatic automatically automation automate khud ऑटो अपनेआप
  report reports riport ripot रिपोर्ट रिपोर्ट्स
  daily roz rozana everyday रोज रोज़ाना
  week weekly hafta hafte haftewar हफ्ते हफ्ता साप्ताहिक
  month monthly mahina mahine महीने महीना मासिक
  ads ad advert advertising advertisement adds campaign campaigns vigyapan ऐड ऐड्स एड्स विज्ञापन कैंपेन
  cost price kharcha kharch paisa paise spend spent kitna expense खर्च खर्चा पैसा कितना
  lead leads enquiry enquiries inquiry लीड लीड्स पूछताछ
  competitor competitors compitetor competetor competiter rival rivals कॉम्पिटिटर प्रतियोगी
  trend trends trending viral वायरल ट्रेंड ट्रेंडिंग
  approve approval approvals aproval apruval manzoori अप्रूवल मंजूरी
  music song songs gaana gana gaane audio sound म्यूजिक गाना गाने
  subtitles subtitle सबटाइटल
  caption captions कैप्शन
  hashtag hashtags हैशटैग
  store shop dukaan dukan स्टोर दुकान
  shopify shopfy shopifi शॉपिफाई
  website site webside वेबसाइट साइट
  traffic visitors visitor visits visit ट्रैफिक विजिटर
  bill billing invoice invoices बिल बिलिंग इनवॉइस
  setting settings setings सेटिंग सेटिंग्स
  creator creators influencer influencers influencr क्रिएटर इन्फ्लुएंसर
  review reviews testimonial testimonials feedback रिव्यू समीक्षा
  product products item प्रोडक्ट सामान
  draft drafts drafs ड्राफ्ट ड्राफ्ट्स
  upload अपलोड
  time samay समय टाइम
  blog blogs article articles ब्लॉग आर्टिकल
  dark black डार्क
  theme mode colour color rang थीम रंग
  fail failed error problem nahi nhi nahin nai not फेल एरर नहीं
  number numbers nambar stats नंबर आंकड़े
  data info information details jaankari jankari डेटा जानकारी
  use chalana chalau chalao chalaye chalayein chalaun istemal इस्तेमाल चलाना चलाएं चलाऊं
  like similar jaisa jaisi jaise aisa aisi aise ऐसी ऐसा जैसी जैसा
  order orders ऑर्डर
  account accounts accont channel channels अकाउंट चैनल
  bulk many multiple saare sabko ढेर सबको
  follow फॉलो
  key keys
  ai artificial एआई
`
  .trim()
  .split('\n')
  .map((line) => line.trim().split(/\s+/));

const meaning = new Map(
  SAME_WORDS.flatMap(([first, ...rest]) => [first, ...rest].map((word) => [word, first]))
);

function words(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

/** Good enough for a list of about eighty entries: "reports" and "report" are one word. */
function stem(word: string): string {
  if (word.length > 4 && /[a-z]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 3 && /[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

function canonical(word: string): string {
  const known = meaning.get(word) ?? meaning.get(stem(word));
  if (known) return known;
  // "scheduled" and "connected" are "schedule" and "connect".
  const past =
    word.endsWith('ed') && (meaning.get(word.slice(0, -1)) ?? meaning.get(word.slice(0, -2)));
  return past || stem(word);
}

function terms(text: string): string[] {
  const all = words(text);
  const kept = all.filter((word) => !STOP_WORDS.has(word));
  return [...new Set(kept.map(canonical))];
}

/** Edits between two words, a swap of two letters counted as one; `most` + 1 when there are more. */
export function editDistance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return Math.min(last[b.length], most + 1);
}

/** Longer words may have more mistakes. Devanagari counts vowel signs as letters, so be strict. */
function allowedEdits(word: string): number {
  if (word.length < 4 || /\d/.test(word)) return 0;
  return word.length < 8 ? 1 : 2;
}

interface IndexedEntry {
  entry: GuideEntry;
  weights: Map<string, number>;
  /** Phrases of two words or more, as terms. */
  phrases: string[][];
  /** Terms of the name in the menu, for the page itself only. */
  name: string[];
}

export interface GuideIndex {
  entries: IndexedEntry[];
  /** How telling a term is: the fewer entries have it, the more. */
  rarity: Map<string, number>;
  /** Every spelling that is known, with its term. For misspelt words. */
  spellings: [spelling: string, term: string][];
}

const WEIGHTS = { title: 3, words: 3, answer: 1, steps: 0.4 } as const;

export function buildGuideIndex(entries: readonly GuideEntry[]): GuideIndex {
  const indexed = entries.map((entry): IndexedEntry => {
    const weights = new Map<string, number>();
    const put = (text: string, weight: number) => {
      for (const term of terms(text)) weights.set(term, Math.max(weights.get(term) ?? 0, weight));
    };
    const phrases = entry.words.split('|');
    put(entry.title.en, WEIGHTS.title);
    put(entry.title.hi, WEIGHTS.title);
    put(entry.words.replaceAll('|', ' '), WEIGHTS.words);
    put(`${entry.answer.en} ${entry.answer.hi}`, WEIGHTS.answer);
    put([...entry.steps.en, ...entry.steps.hi].join(' '), WEIGHTS.steps);
    return {
      entry,
      weights,
      phrases: phrases.map(terms).filter((phrase) => phrase.length > 1),
      name: entry.isPage ? terms(guidePlace(entry)) : [],
    };
  });
  const count = new Map<string, number>();
  for (const { weights } of indexed)
    for (const [term, weight] of weights)
      if (weight >= WEIGHTS.answer) count.set(term, (count.get(term) ?? 0) + 1);
  const rarity = new Map(
    indexed.flatMap(({ weights }) =>
      [...weights.keys()].map(
        (term) => [term, Math.log(1 + entries.length / (count.get(term) ?? 1))] as const
      )
    )
  );
  const spellings = [...rarity.keys()].map((term): [string, string] => [term, term]);
  for (const [spelling, term] of meaning) if (rarity.has(term)) spellings.push([spelling, term]);
  return { entries: indexed, rarity, spellings };
}

interface Match {
  term: string;
  /** 1 = the very word. */
  quality: number;
}

/** Known terms a typed word can stand for. An unfinished last word also counts. */
function matchesOf(typed: string, isLast: boolean, index: GuideIndex): Match[] {
  if (index.rarity.has(typed)) return [{ term: typed, quality: 1 }];
  const found = new Map<string, number>();
  const edits = allowedEdits(typed);
  for (const [spelling, term] of index.spellings) {
    let quality = 0;
    if (isLast && typed.length >= 2 && spelling.startsWith(typed)) quality = 0.8;
    else if (edits > 0 && spelling.length > 3) {
      const distance = editDistance(typed, spelling, edits);
      if (distance <= edits) quality = distance === 1 ? 0.75 : 0.5;
    }
    if (quality > (found.get(term) ?? 0)) found.set(term, quality);
  }
  const best = Math.max(0, ...found.values());
  return [...found]
    .filter(([, quality]) => quality === best)
    .map(([term, quality]) => ({ term, quality }));
}

/** Below this share of the best one, an entry is noise. */
const KEEP_SHARE = 0.45;
/** Share of what was asked that an entry has to be about. */
const MIN_COVERAGE = 0.34;
/** Words that need a thing: "delete" alone, or without the thing that is meant, asks nothing. */
const ACTIONS = new Set(['add', 'create', 'send', 'see', 'change', 'delete', 'error', 'band']);
/** So that "remove a competitor" is near to competitors, not to removing a client. */
const ELSE_SHARE = 0.6;
/** From this share on it is the answer, not only something near. */
const FIT_COVERAGE = 0.66;
/** What a word that is nowhere in the guide weighs, so that "weather report" is less about reports. */
const UNKNOWN_WORD = 1.5;
/** For typing just the name of a page. */
const NAME_BONUS = 6;

export interface GuideFinds {
  /** Best first; empty when there is nothing near. */
  entries: GuideEntry[];
  /** The first one is about what was asked; else they are only near. */
  fits: boolean;
}

export function findGuide(index: GuideIndex, question: string, limit = 5): GuideFinds {
  const typed = terms(question);
  if (typed.length === 0) return { entries: [], fits: false };
  // While the last word is still being typed there is no space or mark behind it.
  const isOpen = /[\p{L}\p{M}\p{N}]$/u.test(question);
  const matches = typed.map((word, at) =>
    matchesOf(word, isOpen && at === typed.length - 1, index)
  );
  const isOnlyAction = typed.every((term) => ACTIONS.has(term));
  const known = new Set(matches.flatMap((found) => found.map(({ term }) => term)));
  const asked = matches.reduce(
    (sum, found, at) =>
      sum +
      (found.length
        ? Math.max(...found.map(({ term }) => index.rarity.get(term) ?? 0))
        : /^\d+$/.test(typed[at])
          ? 0
          : UNKNOWN_WORD),
    0
  );

  const scored = index.entries.flatMap(({ entry, weights, phrases, name }) => {
    let score = 0;
    let covered = 0;
    /** Things that were named and are in the guide, but not in this entry. */
    let isAboutElse = false;
    for (const found of matches) {
      let best = 0;
      let share = 0;
      for (const { term, quality } of found) {
        const weight = weights.get(term) ?? 0;
        const value = (index.rarity.get(term) ?? 0) * quality;
        if (weight * value <= best) continue;
        best = weight * value;
        share = weight >= WEIGHTS.answer ? value : 0;
      }
      score += best;
      covered += share;
      if (!share && found.some(({ term }) => !ACTIONS.has(term))) isAboutElse = true;
    }
    const coverage = covered / asked;
    if (coverage < MIN_COVERAGE) return [];
    for (const phrase of phrases) {
      if (phrase.every((term) => known.has(term))) {
        score += 1.5 * phrase.length;
        break;
      }
    }
    if (name.length && name.length === typed.length && name.every((term) => known.has(term)))
      score += NAME_BONUS;
    // One word asks what something is; more words ask how something is done.
    const kind = entry.isPage ? (typed.length === 1 ? 1.25 : 0.85) : 1;
    const fits = coverage >= FIT_COVERAGE && !isAboutElse && !isOnlyAction;
    if (isAboutElse) score *= ELSE_SHARE;
    return [{ entry, fits, score: score * (0.5 + coverage / 2) * kind }];
  });
  scored.sort((a, b) => b.score - a.score);
  const [first] = scored;
  return {
    entries: scored
      .filter(({ score }) => score >= first.score * KEEP_SHARE)
      .slice(0, limit)
      .map(({ entry }) => entry),
    fits: first?.fits ?? false,
  };
}

export const searchGuide = (index: GuideIndex, question: string, limit?: number): GuideEntry[] =>
  findGuide(index, question, limit).entries;
