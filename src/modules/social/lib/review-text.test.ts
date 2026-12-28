import { describe, expect, it } from 'vitest';
import { REVIEW_LENGTHS, REVIEW_LIMITS } from '../config/review-card';
import {
  claimWarning,
  findPersonal,
  firstNameOf,
  normaliseReview,
  reviewWords,
  reviewWordsProblem,
  shortenReview,
  suggestedFirstName,
  turnWarning,
} from './review-text';

const plain = { hidePersonal: false, shortenTo: null } as const;
const kinds = (text: string) => findPersonal(text).map(({ kind, text: bit }) => [kind, bit]);

/** Made-up texts from many kinds of pieces, the same on every run. */
function* texts(count: number) {
  const pieces =
    'The vase, arrived. well-packed! बहुत सुंदर है। माँ को पसंद आया क्षत्रिय 😍 👨‍👩‍👧 “lovely” … a I’ll \n\t  é não-sei wow!!! (really) ₹1,299 5/5'.split(
      /(?<=\S) /
    );
  let seed = 7;
  const next = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  for (let turn = 0; turn < count; turn += 1) {
    yield Array.from({ length: 1 + next(140) }, () => pieces[next(pieces.length)]).join(
      next(4) ? ' ' : '  \n'
    );
  }
}

describe('shortenReview', () => {
  it('ends at the end of a sentence where it can, else at a word', () => {
    const start = 'The vase came well packed. It stands in our hallway now. ';
    expect(shortenReview(`${start}Every guest asks where it is from and I tell them.`, 90)).toBe(
      'The vase came well packed. It stands in our hallway now…'
    );
    // The first sentence alone would be too little.
    expect(shortenReview('Nice. The vase came well packed and stands in our hallway', 40)).toBe(
      'Nice. The vase came well packed and…'
    );
    expect(shortenReview('It cost me Rs. 500 at Dr. Mehta’s shop and came quickly', 30)).toBe(
      'It cost me Rs. 500 at Dr…'
    );
    expect(shortenReview('गुलदान बहुत सुंदर है। माँ को भी बहुत पसंद आया और अब', 40)).toBe(
      'गुलदान बहुत सुंदर है…'
    );
  });

  it('only ever takes words off the end', () => {
    for (const text of texts(400)) {
      const whole = normaliseReview(text);
      for (const max of [1, 2, 12, 40, ...REVIEW_LENGTHS]) {
        const short = shortenReview(text, max);
        if (whole.length <= max) {
          expect(short).toBe(whole);
          continue;
        }
        expect(short.length).toBeLessThanOrEqual(max);
        expect(short.endsWith('…')).toBe(true);
        const start = short.slice(0, -1);
        expect(whole.startsWith(start)).toBe(true);
        // At the end of a word, when there is one in reach: only marks and spaces follow.
        const rest = whole.slice(start.length);
        if (start && whole.slice(0, max).includes(' ')) expect(rest).toMatch(/^[\s.,;:!?…।–—-]/u);
      }
    }
  });

  it('never cuts a Hindi letter or a smiley in two', () => {
    expect(shortenReview('क्षत्रियक्षत्रिय', 6)).toBe('क्ष…');
    expect(shortenReview('👨‍👩‍👧👨‍👩‍👧', 10)).toBe('👨‍👩‍👧…');
  });
});

describe('reviewWords', () => {
  it('changes nothing until a person asks for it', () => {
    for (const text of texts(100)) {
      expect(reviewWords(text, plain).text).toBe(normaliseReview(text));
    }
    const long = 'good '.repeat(100);
    const words = reviewWords(long, plain);
    expect(words.tooLong).toBe(true);
    expect(reviewWordsProblem(words)).toMatch(/shorten it first/);
    const short = reviewWords(long, { ...plain, shortenTo: 320 });
    expect(short.text.length).toBeLessThanOrEqual(REVIEW_LIMITS.words);
    expect(reviewWordsProblem(short)).toBeNull();
  });

  it('puts "…" in place of personal data and leaves every other word', () => {
    const text = 'Call me on 98765 43210, order #1042 came to a@b.in quickly.';
    expect(reviewWordsProblem(reviewWords(text, plain))).toMatch(
      /a phone number and an email or payment address and an order or other number|holds .*98765 43210/
    );
    const clean = reviewWords(text, { ...plain, hidePersonal: true });
    expect(clean.text).toBe('Call me on …, order … came to … quickly.');
    expect(reviewWordsProblem(clean)).toBeNull();
  });

  it('finds a number that a shorter text would cut in half', () => {
    const text = `${'word '.repeat(31)}98765 43210`;
    expect(reviewWords(text, { ...plain, shortenTo: 160 }).personal).toHaveLength(1);
  });

  it('tells when the part that is cut off turns the review around', () => {
    const good = 'The vase came quickly and it is well made. '.repeat(4);
    const turnOf = (text: string) => reviewWords(text, { ...plain, shortenTo: 160 }).turn;
    for (const [end, word] of [
      ['But the colour faded in a week.', 'But'],
      ['Rang accha hai par ek hafte mein utar gaya', 'par'],
      ['lekin rang utar gaya', 'lekin'],
      ['लेकिन रंग उतर गया।', 'लेकिन'],
      ['रंग अच्छा था पर उतर गया।', 'पर'],
      ['The colour, however, faded.', 'however'],
    ]) {
      expect(turnOf(good + end)).toBe(word);
    }
    // Cut in the middle of the sentence with the "but" in it.
    const words = `Lovely vase, but ${'the colour faded and '.repeat(12)}so on`;
    expect(turnOf(words)).toBe('but');
    expect(turnWarning(reviewWords(words, { ...plain, shortenTo: 160 }))).toMatch(
      /words after “but” are cut off/
    );
    expect(turnOf(`Small but lovely! ${good}`)).toBeNull();
    expect(turnOf(`${good}The button and the parcel are fine.`)).toBeNull();
    expect(turnOf('Good, but small.')).toBeNull();
    expect(turnWarning(reviewWords('Good, but small.', plain))).toBeNull();
  });

  it('needs words', () => {
    for (const text of ['', '   ', '!!!', '😍😍']) {
      expect(reviewWordsProblem(reviewWords(text, plain))).toMatch(/Paste the words/);
    }
  });
});

describe('findPersonal', () => {
  it('finds phone numbers however they are written', () => {
    for (const phone of [
      '9876543210',
      '+91 98765 43210',
      '+91-98765-43210',
      '098765 43210',
      '0141-2345678',
      '(0141) 234 5678',
      '९८७६५४३२१०',
    ]) {
      expect(kinds(`Call ${phone} now`)).toEqual([['phone', phone]]);
    }
  });

  it('finds emails, payment addresses and links', () => {
    expect(kinds('mail priya.s@example.co.in please')).toEqual([
      ['email', 'priya.s@example.co.in'],
    ]);
    expect(kinds('paid to priya@okaxis')).toEqual([['email', 'priya@okaxis']]);
    for (const link of [
      'https://example.com/a?b=1',
      'www.example.xyz',
      'example.in',
      'shop.example.com/p/1',
      'bit.ly/abc',
      'wa.me/919876543210',
    ]) {
      expect(kinds(`see ${link}. Thanks`)).toEqual([['link', link]]);
    }
  });

  it('finds account names', () => {
    for (const [text, name] of [
      ['Follow @priya_sharma.92, lovely', '@priya_sharma.92'],
      ['and @mybrand is great', '@mybrand'],
      ['insta: priya', 'priya'],
      ['Instagram id - priya.sh', 'priya.sh'],
      ['insta-priya_sh', 'priya_sh'],
      ['my insta id is priya_s ok', 'priya_s'],
      ['IG handle priya92', 'priya92'],
      ['FB: priya sharma', 'priya'],
      ['इंस्टा: प्रिया', 'प्रिया'],
    ]) {
      expect(kinds(text)).toEqual([['handle', name]]);
    }
    for (const text of [
      'Saw it on Instagram and loved it',
      'Got 2 @ 500, or @500 each',
      'Your insta page is lovely',
      'The Instagram handle was easy to find',
      'Big: lovely, fig: sweet',
    ]) {
      expect(kinds(text)).toEqual([]);
    }
  });

  it('does not take years and amounts for phone numbers', () => {
    for (const text of [
      'Bought in 2022 2023 2024 and 2025',
      '2023-2024-2025 all good',
      'Prices like 1500 2000 2500 or 15000 20000 are fair',
      'Paid ₹1500 2000 2500 for them',
      'Came 12-10-2026 12-11-2026, both quick',
      'Paid Rs. 125000000 or ₹12,50,000',
      'My bill 2500 rs, 250000/- in all',
    ]) {
      expect(kinds(text)).toEqual([]);
    }
    expect(kinds('In 2024 I paid ₹500. Call 98765 43210')).toEqual([['phone', '98765 43210']]);
    expect(kinds('Call 98000 12300 or 9876 5432 10')).toEqual([
      ['phone', '98000 12300'],
      ['phone', '9876 5432 10'],
    ]);
    // All of a long number, never only its first part.
    expect(kinds('card 1234 5678 9012 3456 ok')).toEqual([['phone', '1234 5678 9012 3456']]);
  });

  it('finds order numbers', () => {
    expect(kinds('My order #1042 came')).toEqual([['order', '#1042']]);
    expect(kinds('Order no. 1042 came')).toEqual([['order', '1042']]);
    expect(kinds('order id: SR-20451 came')).toEqual([['order', 'SR-20451']]);
    expect(kinds('मेरा ऑर्डर नंबर 10425 आया')).toEqual([['order', '10425']]);
    expect(kinds('ref 40512399 came')).toEqual([['order', '40512399']]);
  });

  it('leaves ordinary numbers and marks alone', () => {
    for (const text of [
      'Paid ₹1,299 for 2 of them on 12-10-2026, 5/5!',
      'We ordered 500 pieces, 100% cotton, 24x7 help',
      'Rs. 150000 well spent, ₹250000 too',
      'Great quality.In love with it... and the brand is #1',
      'Came in 3-4 days. No.1 shop, 10/10 and 2nd order soon',
      'वो 5 दिन में आ गया। 2 और मँगाए।',
    ]) {
      expect(kinds(text)).toEqual([]);
    }
  });
});

describe('claimWarning', () => {
  it('warns about a cure or a sure result, in three languages', () => {
    for (const text of [
      'It cured my acne',
      'Guaranteed results in a week',
      '100% effective',
      'Meri bimari jad se theek ho gayi',
      'इससे मेरी बीमारी ठीक हो गई',
      'शुगर की दवा से अच्छा',
    ]) {
      expect(claimWarning(text)).toMatch(/Check with the client/);
    }
  });

  it('says nothing about ordinary praise', () => {
    for (const text of [
      '100% cotton and so soft',
      'Secured well, great packing',
      'A healthy snack for the kids',
      'बहुत अच्छा कपड़ा है',
    ]) {
      expect(claimWarning(text)).toBeNull();
    }
  });
});

describe('firstNameOf', () => {
  it('keeps the first name and nothing else', () => {
    expect(firstNameOf('Priya Sharma')).toBe('Priya');
    expect(firstNameOf('  Dr. Priya  Sharma')).toBe('Priya');
    expect(firstNameOf('Dr.Priya')).toBe('Priya');
    expect(firstNameOf('Priya')).toBe('Priya');
    expect(firstNameOf('प्रिया शर्मा')).toBe('प्रिया');
    expect(firstNameOf('श्रीमती प्रिया')).toBe('प्रिया');
    for (const none of ['priya_sharma92', '@priya', 'priya.sharma', '9876543210', 'Mrs', '']) {
      expect(firstNameOf(none)).toBe('');
    }
    expect(firstNameOf('ब्रि'.repeat(40)).length).toBeLessThanOrEqual(REVIEW_LIMITS.firstName);
  });
});

describe('suggestedFirstName', () => {
  it('only takes it from a full name', () => {
    expect(suggestedFirstName('Priya Sharma')).toBe('Priya');
    expect(suggestedFirstName('Dr. Priya Sharma')).toBe('Priya');
    expect(suggestedFirstName('प्रिया शर्मा')).toBe('प्रिया');
    for (const name of [
      'priya_sharma',
      'priya.sharma_92',
      'Priya',
      'Mr Sharma',
      'Mrs. Sharma',
      'Dr Sharma',
      'Shri Sharma',
      'Smt Sharma',
      'श्रीमती शर्मा',
      'A. Kumar',
      'Website visitor 3F2A',
      '919876543210',
      '',
    ]) {
      expect(suggestedFirstName(name)).toBe('');
    }
  });
});
