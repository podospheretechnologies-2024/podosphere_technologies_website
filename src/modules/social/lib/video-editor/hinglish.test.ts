import { describe, expect, it } from 'vitest';
import { toHinglish } from './hinglish';

describe('toHinglish', () => {
  it.each([
    ['मेरा काम ठीक है।', 'mera kaam theek hai.'],
    ['आप पानी समझना मतलब करना', 'aap pani samajhna matlab karna'],
    ['क्या आप बिज़नेस बढ़ाना चाहते हैं?', 'kya aap business badhana chahte hain?'],
    ['विज्ञापन पर ५० रुपये', 'vigyapan par 50 rupaye'],
    ['गाँव में वाला सवाल', 'gaon mein wala sawal'],
    ['Instagram par sale, 20% off', 'Instagram par sale, 20% off'],
  ])('%s', (hindi, hinglish) => {
    expect(toHinglish(hindi)).toBe(hinglish);
  });

  it('reads a dotted letter in both ways it can be stored', () => {
    expect(toHinglish('ज़रूरी'.normalize('NFC'))).toBe('zaroori');
    expect(toHinglish('ज़रूरी'.normalize('NFD'))).toBe('zaroori');
  });
});
