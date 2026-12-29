import { describe, expect, it } from 'vitest';
import type { ReelBreakdown } from '../../../types/research';
import { cleanVersion, originalsOf, versionInput, type VersionAnswer } from './version.prompt';

const reel: ReelBreakdown = {
  summary: 'A person shows three ways to fold a towel.',
  language: 'English',
  hook: { until: 2, what: 'a claim that many do it wrong', why: 'Probably makes curious.' },
  shots: [
    {
      from: 0,
      to: 2.5,
      seen: 'A person holds up a crumpled towel',
      camera: 'close-up',
      screenText: 'You fold towels wrong',
      spoken: 'You have been folding towels wrong',
      sound: 'fast beat',
      purpose: 'opens a question',
    },
    {
      from: 2.5,
      to: 8,
      seen: 'Hands fold a towel in three steps',
      camera: 'from above',
      screenText: '',
      spoken: 'your whole life so look at this',
      sound: '',
      purpose: 'shows the answer',
    },
  ],
  audio: { voice: 'fast', music: 'upbeat', effects: '' },
  callToAction: 'Follow for more home tips every day',
  whyItWorks: [],
  pace: { cuts: 1, averageSeconds: 4 },
  seconds: 8,
};
const answer = (over: Partial<VersionAnswer> = {}): VersionAnswer => ({
  title: 'How to steep green tea',
  hook: 'Most of us make green tea too hot',
  scenes: [
    { timecode: '0-2s', visual: 'Pour boiling water, then stop', onScreenText: 'Too hot' },
    { timecode: '2-8s', visual: 'Film the cup from above', onScreenText: 'Wait a little' },
  ],
  voiceover: 'Let the water rest first.',
  cta: 'Try it tomorrow morning',
  sound: 'Calm, slow music without a voice',
  needs: ['A cup', 'A kettle'],
  caption: 'Green tea tastes bitter when the water is too hot.',
  hashtags: ['#greentea', 'tea time'],
  ...over,
});
const original = {
  texts: originalsOf(reel, 'Save this for your next wash day'),
  handle: '@fold.guru',
};
const checks = { known: 'Aroma Leaf\nGreen tea for ₹250', avoid: 'cheap' };
const clean = (over: Partial<VersionAnswer> = {}) => cleanVersion(answer(over), original, checks);

describe('versionInput', () => {
  it('never sends the words of the original', () => {
    const input = versionInput({ clientName: 'Aroma Leaf', reel, wish: null, before: null });
    for (const words of ['folding towels wrong', 'You fold', 'home tips', 'look at this']) {
      expect(input).not.toContain(words);
    }
    expect(input).toContain('6 words spoken, 4 words on screen');
  });
});

describe('cleanVersion', () => {
  it('keeps a version of our own', () => {
    const version = clean()!;
    expect(version.leftOut).toEqual([]);
    expect(version.script.hook).toBe('Most of us make green tea too hot');
    expect(version.hashtags).toEqual(['#greentea', '#teatime']);
    expect(version.draftGroup).toBeNull();
  });

  it('takes out what came from the original, also over a cut and from its caption', () => {
    const version = clean({
      hook: 'You have been folding towels wrong!',
      voiceover: 'Now you did this wrong your whole life so look.',
      caption: 'SAVE this for your next wash day, friends',
      cta: 'Ask fold guru',
    })!;
    expect(version.script).toMatchObject({ hook: '', voiceover: '', cta: '' });
    expect(version.caption).toBe('');
    expect(version.leftOut).toHaveLength(4);
  });

  it('keeps no fact that nobody gave, and says so for this page', () => {
    const version = clean({ cta: 'Only ₹99 today', caption: 'Green tea for ₹250.' })!;
    expect(version.script.cta).toBe('');
    expect(version.caption).toBe('Green tea for ₹250.');
    expect(version.leftOut).toEqual([
      'Script, call to action: "₹99" is not in the brand kit or your wish.',
    ]);
  });

  it('puts a caption with a gap on hold, whatever way it is written', () => {
    expect(clean({ caption: 'Now for [PRICE] only.' })!.caption).toBe(
      '[HOLD: fill in price] Now for [PRICE] only.'
    );
    expect(clean({ caption: 'Now for [price here].' })!.caption).toMatch(/^\[HOLD: /);
    expect(clean({ cta: 'Come to [SHOP NAME]' })!.script.cta).toBe('Come to [SHOP NAME]');
  });

  it('names no song', () => {
    expect(clean({ sound: 'The song "Rain on Me"' })!.sound).toBe('');
    expect(clean({ sound: 'Upbeat track by Some Singer' })!.sound).toBe('');
    expect(clean({ sound: 'Upbeat music, led by drums' })!.sound).toBe(
      'Upbeat music, led by drums'
    );
  });

  it('gives nothing when neither an opening nor a scene is left', () => {
    expect(
      clean({
        hook: 'You fold towels wrong',
        scenes: [
          { timecode: '0-2s', visual: 'You have been folding towels wrong', onScreenText: '' },
        ],
      })
    ).toBeNull();
  });
});
