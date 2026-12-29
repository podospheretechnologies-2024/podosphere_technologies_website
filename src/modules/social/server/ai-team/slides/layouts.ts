import 'server-only';
import { SLIDE_HEIGHT, SLIDE_LIMITS, SLIDE_WIDTH } from '../../../config/ai-team';
import type { TeamSlide } from '../../../types/ai-team';
import { cleanText, type CleanText } from './clean-text';
import { drawText, layoutText, markWords, type TextBlock, type TextStyle } from './shape-text';
import type { SlideTheme } from './theme';

/** Nothing but the background shape may come closer to the edge. */
export const SAFE = 80;
const WIDTH = SLIDE_WIDTH - SAFE * 2;
const TOP = SAFE + 4;
/** Below this is the footer. */
const BOTTOM = 1156;
const ROOM = BOTTOM - TOP;

const TITLE: TextStyle = { weight: 700, lineHeight: 1.09, tracking: -0.028, balance: true };
const TEXT: TextStyle = { weight: 500, lineHeight: 1.38, tracking: -0.005 };
const STRONG: TextStyle = { weight: 600, lineHeight: 1.26, tracking: -0.012 };

/** Smallest sizes that people can still read on a phone. */
const MIN_TITLE = 56;
const MIN_TEXT = 32;

type FieldName =
  'label' | 'title' | 'text' | 'list' | 'left label' | 'left text' | 'right label' | 'right text';

export interface BuiltSlide {
  svg: string;
  /** Fields of which something is missing on the slide, because there was no room. */
  cut: FieldName[];
}

export interface CleanSlide {
  layout: TeamSlide['layout'];
  label: CleanText;
  /** The text when no title came: a slide needs one large line. */
  title: CleanText;
  titleIsText: boolean;
  highlight: string;
  text: CleanText;
  items: CleanText[];
  /** More points came than a slide takes. */
  itemsLeftOut: boolean;
  leftLabel: CleanText;
  leftText: CleanText;
  rightLabel: CleanText;
  rightText: CleanText;
}

export function cleanSlide(slide: TeamSlide): CleanSlide {
  const items = slide.items ?? [];
  const title = cleanText(slide.title);
  const text = cleanText(slide.text);
  const titleIsText = !title.text && Boolean(text.text);
  return {
    layout: slide.layout,
    label: cleanText(slide.label),
    title: titleIsText ? { ...text, missing: title.missing } : title,
    titleIsText,
    highlight: cleanText(slide.highlight).text,
    text: titleIsText ? { text: '', missing: text.missing } : text,
    items: items.slice(0, SLIDE_LIMITS.items).map(cleanText),
    itemsLeftOut: items.slice(SLIDE_LIMITS.items).some((item) => item.trim()),
    leftLabel: cleanText(slide.leftLabel),
    leftText: cleanText(slide.leftText),
    rightLabel: cleanText(slide.rightLabel),
    rightText: cleanText(slide.rightText),
  };
}

/** One try at fitting: sizes, and how many lines each text may take. */
interface Attempt {
  title: number;
  text: number;
  item: number;
  titleLines: number;
  textLines: number;
  itemLines: number;
  /**
   * "nicest": also keeps the highlight on one line. "split": a word may go over two lines.
   * "cut": text may end with "…".
   */
  allow: 'nicest' | 'nothing' | 'split' | 'cut';
}

interface Fitted {
  height: number;
  blocks: Partial<Record<FieldName, TextBlock[]>>;
}

/** From large to small; only when even the smallest does not fit is text cut, line by line. */
function attempts(from: { title: number; text: number; item: number }, goodLines: number) {
  const STEPS = 12;
  const sizes = Array.from({ length: STEPS + 1 }, (_, step) => {
    const share = step / STEPS;
    const between = (large: number, small: number) => Math.round(large - (large - small) * share);
    return {
      title: between(from.title, MIN_TITLE),
      text: between(from.text, MIN_TEXT),
      item: between(from.item, MIN_TEXT),
    };
  });
  const free = { textLines: Infinity, itemLines: Infinity };
  const smallest = sizes[STEPS]!;
  const list: Attempt[] = [
    // A title of few lines reads better than a huge one, but not at the price of a tiny one.
    ...sizes
      .filter(({ title }) => title >= Math.min(76, from.title))
      .map((size) => ({ ...size, ...free, titleLines: goodLines, allow: 'nicest' as const })),
    ...sizes.map((size) => ({ ...size, ...free, titleLines: Infinity, allow: 'nothing' as const })),
    { ...smallest, ...free, titleLines: Infinity, allow: 'split' },
  ];
  for (const [titleLines, textLines, itemLines] of [
    [5, 5, 3],
    [4, 3, 3],
    [4, 2, 2],
    [3, 2, 2],
    [3, 1, 2],
    [2, 1, 2],
    [3, 2, 1],
    [2, 1, 1],
  ] as const) {
    list.push({ ...smallest, titleLines, textLines, itemLines, allow: 'cut' });
  }
  return list;
}

function firstThatFits<T extends Fitted>(
  tries: Attempt[],
  room: number,
  build: (attempt: Attempt) => T
): T {
  let fitted: T | undefined;
  for (const attempt of tries) {
    fitted = build(attempt);
    if (fitted.height > room) continue;
    const blocks = Object.values(fitted.blocks).flat();
    if (attempt.allow !== 'cut' && blocks.some((block) => block.cut)) continue;
    const strict = attempt.allow === 'nicest' || attempt.allow === 'nothing';
    if (strict && blocks.some((block) => block.broken)) continue;
    if (attempt.allow === 'nicest' && blocks.some((block) => block.markSplit)) continue;
    break;
  }
  return fitted!;
}

function cutFields(fitted: Fitted): FieldName[] {
  return (Object.keys(fitted.blocks) as FieldName[]).filter((name) =>
    fitted.blocks[name]!.some((block) => block.cut)
  );
}

// ---- Small parts -----------------------------------------------------------------------------

const PILL_HEIGHT = 62;
const PILL_GAP = 38;

function pill(slide: CleanSlide): TextBlock {
  return layoutText(slide.label, { ...STRONG, tracking: 0 }, MIN_TEXT, WIDTH - 56, { maxLines: 1 });
}

/** Text with its small letters in the middle of a height, as the eye expects it. */
function drawCentred(
  block: TextBlock,
  x: number,
  middle: number,
  colour: string,
  options?: Parameters<typeof drawText>[4]
): string {
  const first = block.lines[0];
  const last = block.lines[block.lines.length - 1];
  if (!first || !last) return '';
  const centre = (first.y + last.y) / 2 - block.size * 0.33;
  return drawText(block, x, middle - centre, colour, options);
}

function drawPill(block: TextBlock, y: number, theme: SlideTheme): string {
  return (
    `<rect x="${SAFE}" y="${y}" width="${(block.width + 56).toFixed(1)}" height="${PILL_HEIGHT}"` +
    ` rx="${PILL_HEIGHT / 2}" fill="${theme.strong.fill}"/>` +
    drawCentred(block, SAFE + 28, y + PILL_HEIGHT / 2, theme.strong.ink)
  );
}

function card(x: number, y: number, width: number, height: number, theme: SlideTheme): string {
  const box = `x="${x}" y="${y.toFixed(1)}" width="${width}" height="${height.toFixed(1)}" rx="40"`;
  const shadow = theme.shadow
    ? `<rect ${box} fill="#000000" fill-opacity="${theme.shadow}" filter="url(#soft)" transform="translate(0 18)"/>`
    : '';
  const border = theme.card.border ? ` stroke="${theme.card.border}" stroke-width="2"` : '';
  return `${shadow}<rect ${box} fill="${theme.card.fill}"${border}/>`;
}

function sign(kind: 'tick' | 'cross', x: number, y: number, size: number, colour: string): string {
  const at = (dx: number, dy: number) =>
    `${(x + dx * size).toFixed(1)} ${(y + dy * size).toFixed(1)}`;
  const d =
    kind === 'tick'
      ? `M${at(-0.23, 0.02)}L${at(-0.06, 0.18)}L${at(0.24, -0.16)}`
      : `M${at(-0.17, -0.17)}L${at(0.17, 0.17)}M${at(0.17, -0.17)}L${at(-0.17, 0.17)}`;
  return (
    `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${(size * 0.105).toFixed(1)}"` +
    ` stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

const disc = (x: number, y: number, size: number, fill: string) =>
  `<circle cx="${x}" cy="${y.toFixed(1)}" r="${size / 2}" fill="${fill}"/>`;

/** Large soft forms behind the text. They run off the slide, so it does not look like a box. */
const SHAPES = {
  wave: 'M-140 1180C120 760 360 700 470 960S800 1400 960 960S1010 560 1260 520',
  loop: 'M-120 1010C260 1130 700 1040 830 760S690 380 560 560S640 1160 1240 1250',
  hill: 'M-120 760C200 640 330 900 560 1010S980 900 1220 640',
  ring: 'M1130 330A430 430 0 1 0 1130 1190A430 430 0 1 0 1130 330',
};

function shape(kind: keyof typeof SHAPES, theme: SlideTheme, width = 150): string {
  return `<path d="${SHAPES[kind]}" fill="none" stroke="${theme.shape}" stroke-width="${width}"/>`;
}

// ---- Heading of most layouts -----------------------------------------------------------------

interface Heading extends Fitted {
  draw(y: number): string;
}

function heading(
  slide: CleanSlide,
  theme: SlideTheme,
  attempt: Attempt,
  options: { label?: boolean; text?: boolean } = {}
): Heading {
  const { label = true, text = true } = options;
  const labelBlock = label && slide.label.text ? pill(slide) : null;
  const marks = markWords(slide.title.text, slide.highlight);
  const titleBlock = layoutText(slide.title, TITLE, attempt.title, WIDTH, {
    maxLines: attempt.titleLines,
    marks,
    boxed: theme.mark.kind === 'box' && marks.some(Boolean),
  });
  const textBlock = text
    ? layoutText(slide.text, TEXT, attempt.text, WIDTH, { maxLines: attempt.textLines })
    : null;

  const parts: { height: number; before: number; draw(y: number): string }[] = [];
  if (labelBlock?.lines.length) {
    parts.push({
      height: PILL_HEIGHT,
      before: 0,
      draw: (y) => drawPill(labelBlock, y, theme),
    });
  }
  if (titleBlock.lines.length) {
    parts.push({
      height: titleBlock.height,
      before: PILL_GAP,
      draw: (y) => drawText(titleBlock, SAFE, y, theme.ink, { mark: theme.mark }),
    });
  }
  if (textBlock?.lines.length) {
    parts.push({
      height: textBlock.height,
      before: titleBlock.lines.length ? 18 + attempt.title * 0.12 : PILL_GAP,
      draw: (y) => drawText(textBlock, SAFE, y, theme.body),
    });
  }
  const height = parts.reduce((sum, part, index) => sum + part.height + (index && part.before), 0);
  return {
    height,
    blocks: {
      ...(labelBlock ? { label: [labelBlock] } : {}),
      title: [titleBlock],
      ...(textBlock ? { text: [textBlock] } : {}),
    },
    draw(y) {
      let at = y;
      return parts
        .map((part, index) => {
          if (index) at += part.before;
          const svg = part.draw(at);
          at += part.height;
          return svg;
        })
        .join('');
    },
  };
}

// ---- Layouts ---------------------------------------------------------------------------------

interface Context {
  slide: CleanSlide;
  theme: SlideTheme;
  index: number;
  total: number;
}

const HINDI = /\p{Script=Devanagari}/u;

function cover({ slide, theme, total }: Context): BuiltSlide {
  const swipes = total > 1;
  const SWIPE_ROOM = 120;
  const fitted = firstThatFits(
    attempts({ title: 172, text: 46, item: 44 }, 4),
    ROOM - (swipes ? SWIPE_ROOM : 0),
    (attempt) => heading(slide, theme, attempt)
  );
  let swipe = '';
  if (swipes) {
    const words = HINDI.test(slide.title.text) ? 'स्वाइप करें' : 'Swipe';
    const block = layoutText(cleanText(words), STRONG, 42, WIDTH);
    const middle = BOTTOM - 40;
    const x = SAFE + block.width + 26 + 36;
    swipe =
      drawCentred(block, SAFE, middle, theme.ink) +
      disc(x, middle, 72, theme.strong.fill) +
      `<path d="M${x - 15} ${middle}H${x + 14}M${x + 2} ${middle - 13}L${x + 15} ${middle}L${x + 2} ${middle + 13}"` +
      ` fill="none" stroke="${theme.strong.ink}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return { svg: shape('wave', theme) + fitted.draw(TOP) + swipe, cut: cutFields(fitted) };
}

/** Title alone, large and in the middle: every layout whose own part is empty. */
function titleOnly(context: Context, kind: keyof typeof SHAPES = 'loop'): BuiltSlide {
  const { slide, theme } = context;
  const label = slide.label.text ? PILL_HEIGHT + PILL_GAP : 0;
  const fitted = firstThatFits(
    attempts({ title: 156, text: 48, item: 44 }, 4),
    ROOM - label,
    (attempt) => heading(slide, theme, attempt, { label: false })
  );
  const labelBlock = pill(slide);
  const free = ROOM - label - fitted.height;
  return {
    svg:
      shape(kind, theme) +
      (labelBlock.lines.length ? drawPill(labelBlock, TOP, theme) : '') +
      fitted.draw(TOP + label + free * 0.42),
    cut: [...cutFields(fitted), ...(labelBlock.cut ? (['label'] as const) : [])],
  };
}

function point(context: Context): BuiltSlide {
  const { slide, theme, index } = context;
  if (!slide.text.text) return titleOnly(context);

  const PAD = 52;
  const GAP = 60;
  const fitted = firstThatFits(attempts({ title: 116, text: 50, item: 44 }, 4), ROOM, (attempt) => {
    const head = heading(slide, theme, attempt, { text: false });
    const text = layoutText(slide.text, STRONG_TEXT, attempt.text, WIDTH - PAD * 2, {
      maxLines: attempt.textLines,
    });
    const cardHeight = text.height + PAD * 2 + 44;
    return {
      head,
      text,
      cardHeight,
      height: head.height + GAP + cardHeight,
      blocks: { ...head.blocks, text: [text] },
    };
  });
  const top = BOTTOM - fitted.cardHeight;
  return {
    svg:
      shape(index % 2 ? 'hill' : 'loop', theme) +
      fitted.head.draw(TOP) +
      card(SAFE, top, WIDTH, fitted.cardHeight, theme) +
      `<rect x="${SAFE + PAD}" y="${(top + PAD).toFixed(1)}" width="88" height="12" rx="6" fill="${theme.tick.fill}"/>` +
      drawText(fitted.text, SAFE + PAD, top + PAD + 48, theme.card.ink),
    cut: cutFields(fitted),
  };
}

const STRONG_TEXT: TextStyle = { ...TEXT, weight: 600, lineHeight: 1.34 };

/** Rows of one line get one height, although a Hindi line can be taller than the next. */
function evenHeight(rows: TextBlock[], least: number): number {
  return Math.max(least, ...rows.filter((row) => row.lines.length === 1).map((row) => row.height));
}

function list(context: Context): BuiltSlide {
  const { slide, theme } = context;
  const items = slide.items.filter((item) => item.text);
  if (items.length === 0) return titleOnly(context);

  const PAD = 44;
  const TICK = 54;
  const TEXT_X = PAD + TICK + 28;
  const GAP = 52;
  const EDGE = 16;
  const MIN_ROW_PAD = 12;
  const MAX_ROW_PAD = 36;
  const fitted = firstThatFits(attempts({ title: 104, text: 42, item: 44 }, 3), ROOM, (attempt) => {
    const head = heading(slide, theme, attempt);
    const rows = items.map((item) =>
      layoutText(item, STRONG, attempt.item, WIDTH - TEXT_X - PAD, { maxLines: attempt.itemLines })
    );
    const least = evenHeight(rows, TICK);
    const inner = rows.reduce((sum, row) => sum + Math.max(row.height, least), 0);
    return {
      head,
      rows,
      least,
      inner,
      height: head.height + GAP + EDGE * 2 + inner + rows.length * MIN_ROW_PAD * 2,
      blocks: { ...head.blocks, list: rows },
    };
  });
  const { rows } = fitted;
  const rowPad = Math.min(MAX_ROW_PAD, MIN_ROW_PAD + (ROOM - fitted.height) / rows.length / 2);
  const height = EDGE * 2 + fitted.inner + rows.length * rowPad * 2;
  const top = BOTTOM - height;
  let y = top + EDGE;
  const drawn = rows.map((row, index) => {
    const rowHeight = Math.max(row.height, fitted.least) + rowPad * 2;
    const middle = y + rowHeight / 2;
    y += rowHeight;
    return (
      (index
        ? `<path d="M${SAFE + PAD} ${(middle - rowHeight / 2).toFixed(1)}H${SAFE + WIDTH - PAD}" stroke="${theme.card.line}" stroke-width="2"/>`
        : '') +
      disc(SAFE + PAD + TICK / 2, middle, TICK, theme.tick.fill) +
      sign('tick', SAFE + PAD + TICK / 2, middle, TICK, theme.tick.ink) +
      drawCentred(row, SAFE + TEXT_X, middle, theme.card.ink)
    );
  });
  return {
    svg: fitted.head.draw(TOP) + card(SAFE, top, WIDTH, height, theme) + drawn.join(''),
    cut: cutFields(fitted),
  };
}

function steps(context: Context): BuiltSlide {
  const { slide, theme } = context;
  const items = slide.items.filter((item) => item.text);
  if (items.length === 0) return titleOnly(context);

  const DISC = 80;
  const TEXT_X = DISC + 36;
  const GAP = 60;
  const MIN_BETWEEN = 24;
  const MAX_BETWEEN = 100;
  const fitted = firstThatFits(attempts({ title: 104, text: 42, item: 50 }, 3), ROOM, (attempt) => {
    const head = heading(slide, theme, attempt);
    const rows = items.map((item) =>
      layoutText(item, STRONG, attempt.item, WIDTH - TEXT_X, { maxLines: attempt.itemLines })
    );
    const least = evenHeight(rows, DISC);
    const inner = rows.reduce((sum, row) => sum + Math.max(row.height, least), 0);
    return {
      head,
      rows,
      least,
      inner,
      height: head.height + GAP + inner + (rows.length - 1) * MIN_BETWEEN,
      blocks: { ...head.blocks, list: rows },
    };
  });
  const { rows } = fitted;
  const free = ROOM - fitted.height;
  const between =
    rows.length > 1 ? Math.min(MAX_BETWEEN, MIN_BETWEEN + free / (rows.length - 1)) : 0;
  const height = fitted.inner + (rows.length - 1) * between;
  // Few short steps: not glued to the footer.
  let y = BOTTOM - height - (free - (rows.length - 1) * (between - MIN_BETWEEN)) * 0.4;
  const centres: number[] = [];
  const drawn = rows.map((row, index) => {
    const rowHeight = Math.max(row.height, fitted.least);
    const middle = y + rowHeight / 2;
    centres.push(middle);
    y += rowHeight + between;
    const number = layoutText(cleanText(String(index + 1)), { ...TITLE, tracking: 0 }, 40, DISC);
    return (
      disc(SAFE + DISC / 2, middle, DISC, theme.strong.fill) +
      drawCentred(number, SAFE, middle, theme.strong.ink, { align: 'center', width: DISC }) +
      drawCentred(row, SAFE + TEXT_X, middle, theme.ink)
    );
  });
  const line =
    centres.length > 1
      ? `<path d="M${SAFE + DISC / 2} ${centres[0]!.toFixed(1)}V${centres[centres.length - 1]!.toFixed(1)}" stroke="${theme.strong.fill}" stroke-opacity="0.4" stroke-width="6"/>`
      : '';
  return {
    svg: shape('ring', theme) + fitted.head.draw(TOP) + line + drawn.join(''),
    cut: cutFields(fitted),
  };
}

const WRONG = '#C8281E';
const RIGHT = '#0B7A3B';

function compare(context: Context): BuiltSlide {
  const { slide, theme } = context;
  const sides = [
    { kind: 'cross' as const, label: slide.leftLabel, text: slide.leftText, colour: WRONG },
    { kind: 'tick' as const, label: slide.rightLabel, text: slide.rightText, colour: RIGHT },
  ].filter((side) => side.label.text || side.text.text);
  if (sides.length === 0) return titleOnly(context);

  const BETWEEN = 28;
  const PAD = 38;
  const SIGN = 52;
  const LABEL_GAP = 40;
  const GAP = 52;
  const width = sides.length === 1 ? WIDTH : (WIDTH - BETWEEN) / 2;
  const fitted = firstThatFits(attempts({ title: 104, text: 42, item: 48 }, 3), ROOM, (attempt) => {
    const head = heading(slide, theme, attempt);
    const labels = sides.map((side) =>
      layoutText(side.label, STRONG, Math.min(38, attempt.item), width - PAD * 2 - SIGN - 18, {
        maxLines: attempt.allow === 'cut' ? 2 : Infinity,
      })
    );
    const texts = sides.map((side) =>
      layoutText(side.text, STRONG, attempt.item, width - PAD * 2, {
        // Narrow lines: a short text needs more of them than the text under the title.
        maxLines: attempt.itemLines * 4,
      })
    );
    const labelHeight = Math.max(SIGN, ...labels.map((label) => label.height));
    const textHeight = Math.max(0, ...texts.map((text) => text.height));
    const names = { cross: 'left', tick: 'right' } as const;
    return {
      head,
      labels,
      texts,
      labelHeight,
      cardHeight: PAD * 2 + labelHeight + (textHeight ? LABEL_GAP + textHeight : 0),
      height: head.height + GAP + PAD * 2 + labelHeight + (textHeight ? LABEL_GAP + textHeight : 0),
      blocks: {
        ...head.blocks,
        ...Object.fromEntries(
          sides.flatMap((side, index) => [
            [`${names[side.kind]} label`, [labels[index]!]],
            [`${names[side.kind]} text`, [texts[index]!]],
          ])
        ),
      },
    };
  });
  // Short texts still get cards of a good shape, as long as there is room.
  const height = Math.min(
    ROOM - fitted.head.height - GAP,
    Math.max(fitted.cardHeight, sides.length === 1 ? 0 : 500)
  );
  const top = BOTTOM - height;
  const drawn = sides.map((side, index) => {
    const x = SAFE + index * (width + BETWEEN);
    const middle = top + PAD + fitted.labelHeight / 2;
    return (
      card(x, top, width, height, theme) +
      disc(x + PAD + SIGN / 2, middle, SIGN, side.colour) +
      sign(side.kind, x + PAD + SIGN / 2, middle, SIGN, '#FFFFFF') +
      drawCentred(fitted.labels[index]!, x + PAD + SIGN + 18, middle, side.colour) +
      drawText(
        fitted.texts[index]!,
        x + PAD,
        top + PAD + fitted.labelHeight + LABEL_GAP,
        side.kind === 'cross' ? theme.card.body : theme.card.ink
      )
    );
  });
  return { svg: fitted.head.draw(TOP) + drawn.join(''), cut: cutFields(fitted) };
}

function quote({ slide, theme }: Context): BuiltSlide {
  const label = slide.label.text ? PILL_HEIGHT + PILL_GAP : 0;
  const MARK_ROOM = 170;
  const BAR = 60;
  const fitted = firstThatFits(
    attempts({ title: 112, text: 42, item: 44 }, 6),
    ROOM - label,
    (attempt) => {
      const marks = markWords(slide.title.text, slide.highlight);
      const title = layoutText(slide.title, TITLE, attempt.title, WIDTH, {
        maxLines: attempt.titleLines,
        marks,
        boxed: theme.mark.kind === 'box' && marks.some(Boolean),
      });
      const text = layoutText(slide.text, TEXT, attempt.text, WIDTH - BAR - 24, {
        maxLines: attempt.textLines,
      });
      return {
        title,
        text,
        height: MARK_ROOM + title.height + (text.lines.length ? 44 + text.height : 0),
        blocks: { title: [title], text: [text] },
      };
    }
  );
  const labelBlock = pill(slide);
  const top = TOP + label + (ROOM - label - fitted.height) * 0.42;
  const titleTop = top + MARK_ROOM;
  const textTop = titleTop + fitted.title.height + 44;
  const mark = layoutText(cleanText('“'), { ...TITLE, tracking: 0 }, 340, WIDTH);
  const markColour = theme.mark.kind === 'colour' ? theme.mark.colour : theme.strong.fill;
  return {
    svg:
      shape('ring', theme) +
      (labelBlock.lines.length ? drawPill(labelBlock, TOP, theme) : '') +
      (fitted.title.lines.length ? drawText(mark, SAFE - 12, top, markColour) : '') +
      drawText(fitted.title, SAFE, titleTop, theme.ink, { mark: theme.mark }) +
      (fitted.text.lines.length
        ? `<rect x="${SAFE}" y="${(textTop + fitted.text.lines[0]!.y - fitted.text.size * 0.36).toFixed(1)}" width="${BAR}" height="6" rx="3" fill="${markColour}"/>` +
          drawText(fitted.text, SAFE + BAR + 24, textTop, theme.body)
        : ''),
    cut: [...cutFields(fitted), ...(labelBlock.cut ? (['label'] as const) : [])],
  };
}

function closing({ slide, theme }: Context): BuiltSlide {
  const BUTTON = 112;
  const button = layoutText(slide.label, STRONG, 44, WIDTH - 112, { maxLines: 1 });
  const small = button.cut
    ? layoutText(slide.label, STRONG, 34, WIDTH - 112, { maxLines: 1 })
    : button;
  const buttonRoom = small.lines.length ? BUTTON + 60 : 0;
  const fitted = firstThatFits(
    attempts({ title: 132, text: 46, item: 44 }, 4),
    ROOM - buttonRoom,
    (attempt) => heading(slide, theme, attempt, { label: false })
  );
  const top = TOP + (ROOM - fitted.height - buttonRoom) * 0.42;
  const buttonTop = top + fitted.height + (fitted.height ? 60 : 0);
  return {
    svg:
      shape('hill', theme) +
      fitted.draw(top) +
      (small.lines.length
        ? `<rect x="${SAFE}" y="${buttonTop.toFixed(1)}" width="${(small.width + 112).toFixed(1)}" height="${BUTTON}" rx="${BUTTON / 2}" fill="${theme.strong.fill}"/>` +
          drawCentred(small, SAFE + 56, buttonTop + BUTTON / 2, theme.strong.ink)
        : ''),
    cut: [...cutFields(fitted), ...(small.cut ? (['label'] as const) : [])],
  };
}

const LAYOUTS: Record<TeamSlide['layout'], (context: Context) => BuiltSlide> = {
  cover,
  point,
  list,
  steps,
  compare,
  quote,
  closing,
};

export function buildSlide(context: Context): BuiltSlide {
  const built = (LAYOUTS[context.slide.layout] ?? point)(context);
  return context.slide.titleIsText
    ? { ...built, cut: built.cut.map((name) => (name === 'title' ? 'text' : name)) }
    : built;
}

// ---- Footer ----------------------------------------------------------------------------------

export const FOOTER_MIDDLE = SLIDE_HEIGHT - SAFE - 32;

export function footerText(
  brandName: string | null,
  { index, total, theme }: Omit<Context, 'slide'>
): string {
  const name = brandName
    ? drawCentred(
        layoutText(cleanText(brandName), STRONG, 34, WIDTH - 220, { maxLines: 1 }),
        SAFE,
        FOOTER_MIDDLE,
        theme.ink
      )
    : '';
  const page =
    total > 1
      ? drawCentred(
          layoutText(cleanText(`${index + 1} / ${total}`), { ...STRONG, tracking: 0 }, 30, 200),
          SAFE + WIDTH - 200,
          FOOTER_MIDDLE,
          theme.ink,
          { align: 'right', width: 200 }
        )
      : '';
  return name + page;
}
