import { describe, expect, it } from 'vitest';
import {
  cueAt,
  cueText,
  cuesFromText,
  fitToSeconds,
  groupWords,
  plainScript,
  regroup,
  setCueText,
  setCueTimes,
  spreadWords,
  tidyWords,
} from './subtitles';

const texts = (cues: ReturnType<typeof groupWords>) => cues.map(cueText);
const word = (text: string, start: number, end: number) => ({ text, start, end });

describe('groupWords', () => {
  it('never goes over the number of words, a sentence or a pause', () => {
    const words = spreadWords('Aaj hum batayenge. Ads kaise kaam karte hain aur kyun nahi', 0, 6);
    expect(texts(groupWords(words, 4))).toEqual([
      'Aaj hum batayenge.',
      'Ads kaise kaam karte',
      'hain aur kyun nahi',
    ]);
    const paused = [word('Ek', 0, 0.4), word('minute', 0.4, 0.9), word('ruko', 2.5, 3)];
    expect(texts(groupWords(paused, 5))).toEqual(['Ek minute', 'ruko']);
  });

  it('does not leave one word alone, but shows single words when the style wants them', () => {
    const words = spreadWords('ek do teen char paanch', 0, 5);
    expect(texts(groupWords(words, 4))).toEqual(['ek do teen', 'char paanch']);
    expect(texts(groupWords(words, 1))).toHaveLength(5);
  });

  it('stays up over a short gap and goes away in a long one', () => {
    const cues = groupWords([word('ek.', 0, 1), word('do.', 1.5, 2), word('teen', 5, 6)], 3);
    expect(cues.map(({ start, end }) => [start, end])).toEqual([
      [0, 1.5],
      [1.5, 2],
      [5, 6],
    ]);
  });

  it('keeps words and times when a style shows them differently', () => {
    const cues = cuesFromText('ek do teen char paanch chhe', { start: 1, end: 7 }, 6);
    const small = regroup(cues, 2);
    expect(small.flatMap((cue) => cue.words)).toEqual(cues.flatMap((cue) => cue.words));
    expect(small).toHaveLength(3);
  });
});

describe('editing a subtitle', () => {
  const [cue] = groupWords([word('mera', 1, 1.2), word('kam', 1.2, 2)], 3);

  it('keeps when each word is said while a spelling is corrected', () => {
    expect(setCueText(cue, ' mera  kaam ').words).toEqual([
      word('mera', 1, 1.2),
      word('kaam', 1.2, 2),
    ]);
  });

  it('spreads other words over the same time', () => {
    const { words } = setCueText(cue, 'yeh mera kaam hai');
    expect(words).toHaveLength(4);
    expect(words[0].start).toBe(1);
    expect(words[3].end).toBeCloseTo(2);
  });

  it('moves the words with the times, also when end is before start', () => {
    const moved = setCueTimes(cue, 3, 5);
    expect([moved.words[0].start, moved.words[1].end]).toEqual([3, 5]);
    expect(moved.words[1].start).toBeCloseTo(3.4);
    const odd = setCueTimes(cue, 4, 2);
    expect(odd.end).toBeGreaterThan(odd.start);
  });
});

describe('text of a post', () => {
  it('loses what nobody reads aloud', () => {
    expect(
      plainScript(
        'Sale shuru! 🎉\n\n• 50% off\n▪ Free delivery,\nLink: https://a.in/x #sale @lamps\n...'
      )
    ).toBe('Sale shuru! 50% off. Free delivery, Link:');
    expect(plainScript('#sale #diwali 🎉')).toBe('');
    expect(plainScript('आज से #सेल सेल शुरू।')).toBe('आज से सेल शुरू।');
  });

  it('is cut after a sentence that still fits', () => {
    const script = 'Pehla vakya yahan hai. Doosra vakya thoda lamba hai aur nahi aayega.';
    expect(fitToSeconds(script, 3)).toBe('Pehla vakya yahan hai.');
    expect(fitToSeconds(script, 60)).toBe(script);
    expect(
      fitToSeconds('ek do teen char paanch chhe saat aath nau das', 2).split(' ')
    ).toHaveLength(5);
  });
});

describe('full stops inside a text', () => {
  it('do not cut prices', () => {
    expect(fitToSeconds('Is Diwali humne sirf 4.5 lakh me sab kiya aur phir', 3)).toBe(
      'Is Diwali humne sirf 4.5 lakh me'
    );
    const cues = cuesFromText('Sirf Rs. 1,499.00 mein. Aaj hi', { start: 0, end: 5 }, 5);
    expect(texts(cues)).toEqual(['Sirf Rs. 1,499.00 mein.', 'Aaj hi']);
  });
});

describe('two subtitles at the same time', () => {
  const [first] = groupWords([word('ek', 0, 2), word('do', 2, 4)], 3);
  const [second] = groupWords([word('naya', 1, 2.5)], 3);

  it('shows the newer one', () => {
    expect(cueAt([first, second], 1.5)).toBe(second);
    expect(cueAt([first, second], 3)).toBe(first);
  });

  it('keeps every word when the style changes', () => {
    const cues = regroup([first, second], 2);
    expect(cues.map(cueText)).toEqual(['ek naya', 'do']);
    for (const cue of cues) expect(cue.end).toBeGreaterThan(cue.start);
  });
});

describe('tidyWords', () => {
  it('does not lose words after one wrong end', () => {
    const heard = [word('a', 0, 10), word('b', 1, 2), word('c', 2, 3)];
    expect(tidyWords(heard, 10)).toEqual([word('a', 0, 1), word('b', 1, 2), word('c', 2, 3)]);
  });

  it('repairs what speech recognition leaves open', () => {
    expect(
      tidyWords(
        [
          { text: ' Namaste', start: 0.2, end: 0.8 },
          { text: ',', start: 0.8, end: 0.8 },
          { text: ' ', start: 0.8, end: 0.9 },
          { text: ' dosto', start: 0.7, end: null },
          { text: ' late', start: 9, end: 12 },
          { text: ' gone', start: 12, end: 13 },
        ],
        10
      )
    ).toEqual([word('Namaste,', 0.2, 0.8), word('dosto', 0.8, 1.1), word('late', 9, 10)]);
  });
});
