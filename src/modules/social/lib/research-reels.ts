import { REEL_LIMITS } from '../config/research';
import type { ReelBreakdown, ReelShot, ReelVersion } from '../types/research';
import { reelScriptText } from './ai-team.client';

/* ---------- Links ---------- */

const INSTAGRAM_HOSTS = ['instagram.com', 'www.instagram.com', 'm.instagram.com'];
/**
 * instagram.com/reel/ABC, /reels/ABC, /p/ABC, and the same after a name: /brand/reel/ABC. Not
 * /share/reel/ABC, whose code is another one.
 */
const REEL_PATH = /^\/(?:(?!share\/)[\w.]{1,30}\/)?(?:reel|reels|p)\/([\w-]{5,40})\/?$/;

/** The part of a link that names one post on Instagram; null for anything else. */
export function reelCode(link: string): string | null {
  const text = link.trim();
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (!INSTAGRAM_HOSTS.includes(url.hostname) || url.port || url.username) return null;
  const code = REEL_PATH.exec(url.pathname)?.[1] ?? null;
  // instagram.com/reels/audio/123 is a sound, not a reel.
  return code === 'audio' ? null : code;
}

/** The link without what Instagram adds to see who shared it. */
export function cleanReelLink(link: string): string | null {
  const code = reelCode(link);
  return code && `https://www.instagram.com/reel/${code}/`;
}

/* ---------- Words on the screen ---------- */

/** "0:04", or "0:04.5" where it matters. */
export function timeLabel(seconds: number, exact = false): string {
  const tenths = Math.round(seconds * 10);
  const whole = exact ? Math.floor(tenths / 10) : Math.round(seconds);
  const label = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  return exact && tenths % 10 ? `${label}.${tenths % 10}` : label;
}

export function lengthLabel(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 60) return `${whole} sec`;
  const rest = whole % 60;
  return `${Math.floor(whole / 60)} min${rest ? ` ${rest} sec` : ''}`;
}

/** The shot that plays at this moment. */
export function shotAt(shots: readonly Pick<ReelShot, 'from'>[], time: number): number {
  let current = 0;
  shots.forEach((shot, index) => {
    // A jump to 4.5 can end at 4.4999.
    if (shot.from <= time + 0.05) current = index;
  });
  return current;
}

/** Why this file cannot be used, before it is sent. */
export function reelFileProblem(file: { size: number }): string | null {
  if (file.size === 0) return 'This file is empty.';
  if (file.size > REEL_LIMITS.bytes) {
    return `This video is too large. The limit is ${REEL_LIMITS.bytes / (1024 * 1024)} MB.`;
  }
  return null;
}

/* ---------- Copy as text ---------- */

const lines = (parts: readonly [string, string][]) =>
  parts.flatMap(([label, text]) => (text ? [`${label}: ${text}`] : []));

export function breakdownText(title: string, reel: ReelBreakdown): string {
  const shots = reel.shots.map((shot, index) =>
    [
      `${index + 1}. ${timeLabel(shot.from, true)} to ${timeLabel(shot.to, true)}`,
      ...lines([
        ['Seen', shot.seen],
        ['Camera', shot.camera],
        ['On screen', shot.screenText],
        ['Spoken', shot.spoken],
        ['Sound', shot.sound],
        ['What it does (guess)', shot.purpose],
      ]),
    ].join('\n')
  );
  return [
    title,
    reel.summary,
    lines([
      ['Opening', reel.hook.what],
      ['Voice', reel.audio.voice],
      ['Music', reel.audio.music],
      ['Other sounds', reel.audio.effects],
      ['Call to action', reel.callToAction],
    ]).join('\n'),
    ...shots,
    reel.whyItWorks.length
      ? `Why it probably works (guesses)\n${reel.whyItWorks.map((why) => `- ${why}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function versionText(version: ReelVersion): string {
  const { title, script, sound, needs, caption, hashtags } = version;
  return [
    title,
    reelScriptText(script),
    sound && `Sound: ${sound}`,
    needs.length ? `Needed: ${needs.join(', ')}` : '',
    caption && `Caption:\n${caption}`,
    hashtags.join(' '),
  ]
    .filter(Boolean)
    .join('\n\n');
}
