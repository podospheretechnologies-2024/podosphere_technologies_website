/** A colour of the style, or one that the person picks: `accent`, and text that is readable on it. */
export type SubtitlePaint = 'accent' | 'onAccent' | `#${string}` | `rgba(${string})`;

export type SubtitleFont = 'clean' | 'round' | 'tall' | 'typed';

export interface SubtitleStyle {
  id: string;
  name: string;
  group: 'Simple' | 'Follows the voice' | 'Big' | 'Fun';
  font: SubtitleFont;
  weight: number;
  /** On a video 1080 wide. */
  size: number;
  uppercase?: boolean;
  /** Most words on screen at once. */
  words: number;
  colour: SubtitlePaint;
  /** The word that is being said. */
  spoken?: { colour?: SubtitlePaint; box?: SubtitlePaint; line?: SubtitlePaint; grow?: number };
  /** Colour runs through the words from left to right with the voice. */
  sweep?: SubtitlePaint;
  /** Words or letters appear when they are said. */
  reveal?: 'word' | 'letter';
  /** The longest word of every subtitle stands out. */
  keyword?: SubtitlePaint;
  /** The second line has its own colour. */
  secondLine?: SubtitlePaint;
  box?: {
    fill: SubtitlePaint;
    /** One box around everything, or one for each line. */
    around: 'all' | 'line';
    radius: number;
    /** A shadow without blur, like a sticker or a comic. */
    hardShadow?: SubtitlePaint;
    /** A coloured strip on the left side. */
    tab?: SubtitlePaint;
    /** Slanted like a stroke of a marker pen. */
    slant?: boolean;
    /** The small corner of a chat bubble. */
    tail?: boolean;
  };
  stroke?: { colour: SubtitlePaint; width: number };
  glow?: SubtitlePaint;
  softShadow?: boolean;
  enter?: 'pop' | 'rise' | 'fade';
  /** Degrees. */
  tilt?: number;
}

const WHITE = '#FFFFFF';
const INK = '#0B0B12';

/** Our own designs. The order is the order in the list. */
export const SUBTITLE_STYLES: readonly SubtitleStyle[] = [
  {
    id: 'spotlight',
    name: 'Spotlight',
    group: 'Follows the voice',
    font: 'clean',
    weight: 800,
    size: 78,
    words: 5,
    colour: WHITE,
    spoken: { colour: 'accent', grow: 1.06 },
    stroke: { colour: INK, width: 12 },
    enter: 'pop',
  },
  {
    id: 'moving-box',
    name: 'Moving box',
    group: 'Follows the voice',
    font: 'clean',
    weight: 800,
    size: 74,
    words: 5,
    colour: WHITE,
    spoken: { colour: 'onAccent', box: 'accent' },
    stroke: { colour: INK, width: 10 },
  },
  {
    id: 'fill-up',
    name: 'Fill up',
    group: 'Follows the voice',
    font: 'clean',
    weight: 800,
    size: 74,
    words: 5,
    colour: WHITE,
    sweep: 'accent',
    stroke: { colour: INK, width: 12 },
  },
  {
    id: 'underline',
    name: 'Underline',
    group: 'Follows the voice',
    font: 'clean',
    weight: 700,
    size: 70,
    words: 5,
    colour: WHITE,
    spoken: { line: 'accent' },
    softShadow: true,
    enter: 'fade',
  },
  {
    id: 'word-by-word',
    name: 'Word by word',
    group: 'Follows the voice',
    font: 'round',
    weight: 800,
    size: 82,
    words: 6,
    colour: WHITE,
    reveal: 'word',
    secondLine: 'accent',
    stroke: { colour: INK, width: 12 },
  },
  {
    id: 'dark-karaoke',
    name: 'Dark bar',
    group: 'Follows the voice',
    font: 'clean',
    weight: 700,
    size: 62,
    words: 6,
    colour: 'rgba(255,255,255,0.55)',
    spoken: { colour: WHITE },
    box: { fill: 'rgba(8,8,16,0.82)', around: 'all', radius: 30 },
  },
  {
    id: 'simple-line',
    name: 'Simple line',
    group: 'Simple',
    font: 'clean',
    weight: 700,
    size: 58,
    words: 7,
    colour: WHITE,
    softShadow: true,
  },
  {
    id: 'soft-box',
    name: 'Soft box',
    group: 'Simple',
    font: 'clean',
    weight: 700,
    size: 56,
    words: 7,
    colour: WHITE,
    box: { fill: 'rgba(8,8,16,0.72)', around: 'line', radius: 16 },
  },
  {
    id: 'bold-box',
    name: 'Bold box',
    group: 'Simple',
    font: 'clean',
    weight: 800,
    size: 66,
    words: 5,
    colour: INK,
    box: { fill: WHITE, around: 'line', radius: 18 },
    enter: 'pop',
  },
  {
    id: 'brand-box',
    name: 'Brand box',
    group: 'Simple',
    font: 'clean',
    weight: 800,
    size: 66,
    words: 5,
    colour: 'onAccent',
    box: { fill: 'accent', around: 'line', radius: 18 },
    enter: 'rise',
  },
  {
    id: 'news-strip',
    name: 'News strip',
    group: 'Simple',
    font: 'tall',
    weight: 700,
    size: 70,
    words: 7,
    colour: INK,
    box: { fill: WHITE, around: 'all', radius: 6, tab: 'accent' },
    enter: 'rise',
  },
  {
    id: 'typewriter',
    name: 'Typewriter',
    group: 'Simple',
    font: 'typed',
    weight: 700,
    size: 56,
    words: 7,
    colour: WHITE,
    reveal: 'letter',
    box: { fill: 'rgba(8,8,16,0.78)', around: 'line', radius: 8 },
  },
  {
    id: 'pop-words',
    name: 'Pop words',
    group: 'Big',
    font: 'clean',
    weight: 800,
    size: 116,
    uppercase: true,
    words: 3,
    colour: WHITE,
    keyword: 'accent',
    stroke: { colour: INK, width: 18 },
    enter: 'pop',
  },
  {
    id: 'one-word',
    name: 'One word',
    group: 'Big',
    font: 'clean',
    weight: 800,
    size: 150,
    uppercase: true,
    words: 1,
    colour: 'accent',
    stroke: { colour: INK, width: 20 },
    enter: 'pop',
  },
  {
    id: 'poster',
    name: 'Poster',
    group: 'Big',
    font: 'tall',
    weight: 700,
    size: 146,
    uppercase: true,
    words: 4,
    colour: WHITE,
    secondLine: 'accent',
    softShadow: true,
    enter: 'rise',
  },
  {
    id: 'sticker',
    name: 'Sticker',
    group: 'Fun',
    font: 'round',
    weight: 800,
    size: 78,
    words: 4,
    colour: 'onAccent',
    box: { fill: 'accent', around: 'all', radius: 26, hardShadow: INK },
    tilt: -3,
    enter: 'pop',
  },
  {
    id: 'marker',
    name: 'Marker pen',
    group: 'Fun',
    font: 'round',
    weight: 800,
    size: 78,
    words: 5,
    colour: 'onAccent',
    box: { fill: 'accent', around: 'line', radius: 4, slant: true },
    enter: 'fade',
  },
  {
    id: 'neon',
    name: 'Neon',
    group: 'Fun',
    font: 'round',
    weight: 800,
    size: 86,
    words: 4,
    colour: WHITE,
    glow: 'accent',
    enter: 'fade',
  },
  {
    id: 'chat',
    name: 'Chat bubble',
    group: 'Fun',
    font: 'clean',
    weight: 700,
    size: 60,
    words: 7,
    colour: INK,
    box: { fill: WHITE, around: 'all', radius: 44, tail: true },
    enter: 'pop',
  },
];

export const SUBTITLE_STYLE_GROUPS = ['Follows the voice', 'Big', 'Simple', 'Fun'] as const;

export function findSubtitleStyle(id: string): SubtitleStyle {
  return SUBTITLE_STYLES.find((style) => style.id === id) ?? SUBTITLE_STYLES[0];
}

/** Easy to read on nearly every video. Shown next to the client's own brand colour. */
export const SUBTITLE_ACCENTS = ['#FFD93D', '#22E07A', '#FF5C7A', '#4DA3FF', '#FF8A3D'] as const;
