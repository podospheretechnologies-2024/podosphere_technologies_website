import { describe, expect, it } from 'vitest';
import type { ReelBreakdown } from '../types/research';
import { breakdownText, cleanReelLink, reelCode, shotAt, timeLabel } from './research-reels';

describe('reel links', () => {
  it('finds the reel in every way people copy a link', () => {
    for (const link of [
      'https://www.instagram.com/reel/DAbc-12_x/?igsh=abc&utm_source=qr',
      'instagram.com/reels/DAbc-12_x',
      ' https://m.instagram.com/p/DAbc-12_x/ ',
      'https://www.instagram.com/some.brand/reel/DAbc-12_x/#frag',
    ]) {
      expect(cleanReelLink(link)).toBe('https://www.instagram.com/reel/DAbc-12_x/');
    }
  });

  it('refuses everything that is not one reel on Instagram', () => {
    for (const link of [
      '',
      'hello',
      'https://instagram.com.evil.example/reel/DAbc-12_x/',
      'https://evil.example/instagram.com/reel/DAbc-12_x/',
      'https://www.instagram.com@evil.example/reel/DAbc-12_x/',
      'https://www.instagram.com/some.brand/',
      'https://www.instagram.com/reels/audio/123456/',
      'https://www.instagram.com/share/reel/BAabcDEFgh/',
      'https://www.instagram.com/stories/brand/12345678/',
      'javascript:alert(1)',
    ]) {
      expect(reelCode(link), link).toBeNull();
    }
  });
});

it('says times the way a player does', () => {
  expect([0, 4.5, 65, 59.97].map((value) => timeLabel(value, true))).toEqual([
    '0:00',
    '0:04.5',
    '1:05',
    '1:00',
  ]);
  expect(timeLabel(64.6)).toBe('1:05');
});

it('knows the shot that plays, also right after a jump', () => {
  const shots = [{ from: 0 }, { from: 2.5 }, { from: 7 }];
  expect([0, 2.4999, 2.4, 100].map((time) => shotAt(shots, time))).toEqual([0, 1, 0, 2]);
});

it('copies only what was found', () => {
  const reel: ReelBreakdown = {
    summary: 'A person folds a cloth.',
    language: '',
    hook: { until: 2, what: 'a quick result', why: '' },
    shots: [
      {
        from: 0,
        to: 2.5,
        seen: 'Folding',
        camera: '',
        screenText: 'Tip 1',
        spoken: '',
        sound: '',
        purpose: '',
      },
    ],
    audio: { voice: '', music: 'calm', effects: '' },
    callToAction: '',
    whyItWorks: ['It is probably short enough.'],
    pace: { cuts: 0, averageSeconds: 2.5 },
    seconds: 2.5,
  };
  expect(breakdownText('My reel', reel)).toBe(
    [
      'My reel',
      'A person folds a cloth.',
      'Opening: a quick result\nMusic: calm',
      '1. 0:00 to 0:02.5\nSeen: Folding\nOn screen: Tip 1',
      'Why it probably works (guesses)\n- It is probably short enough.',
    ].join('\n\n')
  );
});
