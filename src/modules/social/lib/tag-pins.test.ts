import { describe, expect, it } from 'vitest';
import {
  freePlace,
  isDrag,
  isPictureFull,
  nudge,
  pinProblem,
  placeOfTap,
  tagsAfterMediaChange,
  toPins,
  toTags,
  usernameProblem,
  type TagPin,
} from './tag-pins';

const pin = (key: string, username: string, mediaId = 'a'): TagPin => ({
  key,
  username,
  mediaId,
  x: 0.5,
  y: 0.5,
});

describe('where a tag is', () => {
  it('is the same part of the picture on every screen', () => {
    const tap = { clientX: 150, clientY: 260 };
    expect(placeOfTap({ left: 100, top: 10, width: 200, height: 1000 }, tap)).toEqual({
      x: 0.25,
      y: 0.25,
    });
    expect(placeOfTap({ left: 100, top: 10, width: 400, height: 500 }, tap)).toEqual({
      x: 0.125,
      y: 0.5,
    });
  });

  it('stays inside the picture', () => {
    const box = { left: 0, top: 0, width: 100, height: 100 };
    expect(placeOfTap(box, { clientX: -5, clientY: 101 })).toEqual({ x: 0, y: 1 });
    expect(placeOfTap({ ...box, width: 0 }, { clientX: 0, clientY: 10 }).x).toBe(0.5);
  });

  it('moves with a finger that goes somewhere, not with one that trembles', () => {
    const from = { clientX: 100, clientY: 100 };
    expect(isDrag(from, { clientX: 102, clientY: 98 })).toBe(false);
    expect(isDrag(from, { clientX: 100, clientY: 90 })).toBe(true);
  });

  it('moves with the arrow keys, in bigger steps with Shift', () => {
    const at = { x: 0.5, y: 0.5 };
    expect(nudge(at, 'ArrowLeft', false)).toEqual({ x: 0.49, y: 0.5 });
    expect(nudge(at, 'ArrowDown', true)).toEqual({ x: 0.5, y: 0.55 });
    expect(nudge({ x: 1, y: 0 }, 'ArrowRight', true)).toEqual({ x: 1, y: 0 });
    expect(nudge(at, 'Enter', false)).toBeNull();
  });

  it('is the middle for a new one, or below somebody who is there', () => {
    expect(freePlace([])).toEqual({ x: 0.5, y: 0.5 });
    expect(freePlace([{ x: 0.5, y: 0.5 }])).toEqual({ x: 0.5, y: 0.6 });
    const column = Array.from({ length: 11 }, (_, at) => ({ x: 0.5, y: at / 10 }));
    expect(freePlace(column).y).toBe(1);
  });
});

describe('names', () => {
  it('says what is wrong with one', () => {
    expect(usernameProblem(' ', [])).toMatch(/Type the Instagram name/);
    expect(usernameProblem('asha decor', [])).toMatch(/only letters/);
    expect(usernameProblem('@Asha', ['asha'])).toBe('@asha is here already');
    expect(usernameProblem('@Asha', ['ravi'])).toBeNull();
  });

  it('blames the second of two equal ones, and only on the same picture', () => {
    const pins = [pin('1', 'asha'), pin('2', '@Asha'), pin('3', 'asha', 'b')];
    expect(pins.map((entry) => pinProblem(entry, pins))).toEqual([
      null,
      '@asha is here already',
      null,
    ]);
  });
});

it('turns tags into pins and back', () => {
  const tags = [
    { mediaId: 'a', username: 'asha', x: 0.1, y: 0.2 },
    { mediaId: 'video', username: 'ravi' },
  ];
  expect(toTags(toPins(tags, ['a']))).toEqual([tags[0]]);
  expect(toPins([{ mediaId: 'a', username: 'asha' }], ['a'])[0]).toMatchObject({ x: 0.5, y: 0.5 });
});

it('takes 20 people on one picture', () => {
  const pins = Array.from({ length: 20 }, (_, at) => pin(`${at}`, `n${at}`));
  expect(isPictureFull(pins, 'a')).toBe(true);
  expect(isPictureFull(pins, 'b')).toBe(false);
});

describe('tags when the files change', () => {
  const file = (id: string, type = 'image') => ({ id, type });
  const tags = [
    { mediaId: 'a', username: 'asha', x: 0.1, y: 0.2 },
    { mediaId: 'b', username: 'ravi', x: 0.1, y: 0.2 },
  ];

  it('stay with their picture in another order, and go with it', () => {
    const both = [file('a'), file('b')];
    expect(tagsAfterMediaChange(tags, both, [file('b'), file('a')])).toEqual(tags);
    expect(tagsAfterMediaChange(tags, both, [file('b')])).toEqual([tags[1]]);
  });

  it('do not move to another picture', () => {
    expect(tagsAfterMediaChange([tags[0]], [file('a')], [file('c')])).toEqual([]);
  });

  it('stay with a reel that comes back from the video editor', () => {
    const people = [{ mediaId: 'v', username: 'asha' }];
    expect(tagsAfterMediaChange(people, [file('v', 'video')], [file('w', 'video')])).toEqual([
      { mediaId: 'w', username: 'asha' },
    ]);
  });
});
