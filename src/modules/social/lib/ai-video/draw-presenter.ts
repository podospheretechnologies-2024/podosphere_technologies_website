import type { AiPresenter } from '../../config/ai-presenters';
import type { MouthFrame } from './analyze-voice';

type Ctx = CanvasRenderingContext2D;

export interface PresenterPose {
  /** Seconds since the start; drives breathing, nodding and blinking. */
  time: number;
  mouth: MouthFrame;
}

/** The presenter is drawn in a 1000 x 1000 box: shoulders at the bottom edge, head in the middle. */
export const PRESENTER_BOX = 1000;

const BLINK_SECONDS = 0.16;

/** 1 = eyes open, 0 = shut. Blinks come at uneven moments, the same ones on every render. */
export function eyeOpenness(time: number): number {
  const slot = Math.floor(time / 3.1);
  const at = slot * 3.1 + 1.1 + (Math.sin(slot * 12.9898) * 0.5 + 0.5) * 1.5;
  const distance = Math.abs(time - at) / (BLINK_SECONDS / 2);
  return Math.min(1, distance);
}

function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx: Ctx, fill: string | CanvasGradient, path: () => void) {
  ctx.beginPath();
  path();
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawBody(ctx: Ctx, { look }: AiPresenter) {
  const cloth = ctx.createLinearGradient(0, 700, 0, 1010);
  cloth.addColorStop(0, look.jacket);
  cloth.addColorStop(1, look.jacketShade);
  // Shoulders
  shape(ctx, cloth, () => {
    ctx.moveTo(90, 1010);
    ctx.bezierCurveTo(100, 850, 180, 800, 330, 762);
    ctx.quadraticCurveTo(410, 738, 420, 700);
    ctx.lineTo(580, 700);
    ctx.quadraticCurveTo(590, 738, 670, 762);
    ctx.bezierCurveTo(820, 800, 900, 850, 910, 1010);
  });
  // Shirt in the opening of the jacket
  shape(ctx, look.shirt, () => {
    ctx.moveTo(408, 728);
    ctx.lineTo(500, 1010);
    ctx.lineTo(592, 728);
    ctx.quadraticCurveTo(500, 800, 408, 728);
  });
  // Lapels
  for (const side of [-1, 1]) {
    shape(ctx, look.jacketShade, () => {
      ctx.moveTo(500 + side * 96, 724);
      ctx.lineTo(500 + side * 176, 806);
      ctx.lineTo(500 + side * 132, 838);
      ctx.lineTo(500 + side * 150, 866);
      ctx.lineTo(500 + side * 4, 1010);
      ctx.quadraticCurveTo(500 + side * 50, 860, 500 + side * 92, 740);
    });
  }
}

function drawNeck(ctx: Ctx, { look }: AiPresenter) {
  shape(ctx, look.skin, () => {
    ctx.moveTo(428, 590);
    ctx.lineTo(572, 590);
    ctx.bezierCurveTo(572, 690, 584, 716, 600, 732);
    ctx.quadraticCurveTo(500, 850, 400, 732);
    ctx.bezierCurveTo(416, 716, 428, 690, 428, 590);
  });
  // Shadow of the chin
  shape(ctx, look.skinShade, () => {
    ctx.moveTo(428, 610);
    ctx.lineTo(572, 610);
    ctx.lineTo(573, 664);
    ctx.quadraticCurveTo(500, 716, 427, 664);
  });
}

function drawHairBehind(ctx: Ctx, { look }: AiPresenter) {
  if (look.hairStyle === 'long') {
    const strands = ctx.createLinearGradient(260, 0, 740, 0);
    strands.addColorStop(0, look.hair);
    strands.addColorStop(0.5, look.hairLight);
    strands.addColorStop(1, look.hair);
    shape(ctx, strands, () => {
      ctx.moveTo(500, 158);
      ctx.bezierCurveTo(300, 150, 268, 320, 276, 470);
      ctx.bezierCurveTo(282, 600, 236, 700, 276, 812);
      ctx.bezierCurveTo(330, 846, 400, 800, 420, 740);
      ctx.lineTo(580, 740);
      ctx.bezierCurveTo(600, 800, 670, 846, 724, 812);
      ctx.bezierCurveTo(764, 700, 718, 600, 724, 470);
      ctx.bezierCurveTo(732, 320, 700, 150, 500, 158);
    });
  }
  if (look.hairStyle === 'bun') {
    ellipse(ctx, 500, 150, 92, 82, look.hair);
    ctx.strokeStyle = look.hairLight;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(500, 158, 58, Math.PI * 1.1, Math.PI * 1.75);
    ctx.stroke();
    ellipse(ctx, 500, 372, 206, 214, look.hair);
  }
}

function facePath(ctx: Ctx) {
  ctx.moveTo(318, 400);
  ctx.bezierCurveTo(318, 250, 400, 196, 500, 196);
  ctx.bezierCurveTo(600, 196, 682, 250, 682, 400);
  ctx.bezierCurveTo(682, 520, 640, 596, 566, 640);
  ctx.quadraticCurveTo(500, 676, 434, 640);
  ctx.bezierCurveTo(360, 596, 318, 520, 318, 400);
}

function drawHairFront(ctx: Ctx, { look }: AiPresenter) {
  if (look.hairStyle === 'long') {
    // Side parting
    for (const [edge, part, dir] of [
      [306, 556, -1],
      [694, 556, 1],
    ] as const) {
      shape(ctx, look.hair, () => {
        ctx.moveTo(part, 168);
        ctx.bezierCurveTo(part + dir * 110, 150, edge + dir * 6, 230, edge + dir * 12, 470);
        ctx.quadraticCurveTo(edge - dir * 22, 420, edge - dir * 28, 368);
        ctx.bezierCurveTo(edge - dir * 60, 330, part + dir * 34, 290, part, 214);
      });
    }
    ctx.strokeStyle = look.hairLight;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(530, 204);
    ctx.bezierCurveTo(470, 270, 380, 290, 322, 356);
    ctx.moveTo(590, 208);
    ctx.bezierCurveTo(622, 262, 656, 280, 680, 338);
    ctx.stroke();
  }
  if (look.hairStyle === 'bun') {
    shape(ctx, look.hair, () => {
      ctx.moveTo(302, 420);
      ctx.bezierCurveTo(290, 230, 390, 166, 500, 166);
      ctx.bezierCurveTo(610, 166, 710, 230, 698, 420);
      ctx.bezierCurveTo(676, 330, 610, 268, 500, 262);
      ctx.bezierCurveTo(390, 268, 324, 330, 302, 420);
    });
    ctx.strokeStyle = look.hairLight;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(470, 186);
    ctx.bezierCurveTo(400, 204, 350, 250, 330, 320);
    ctx.moveTo(530, 186);
    ctx.bezierCurveTo(600, 204, 650, 250, 670, 320);
    ctx.stroke();
  }
  if (look.hairStyle === 'short') {
    shape(ctx, look.hair, () => {
      ctx.moveTo(306, 416);
      ctx.bezierCurveTo(276, 250, 330, 150, 470, 138);
      ctx.bezierCurveTo(560, 112, 690, 150, 704, 268);
      ctx.bezierCurveTo(714, 320, 706, 370, 694, 416);
      ctx.bezierCurveTo(684, 380, 678, 340, 660, 306);
      ctx.bezierCurveTo(560, 312, 440, 296, 372, 262);
      ctx.bezierCurveTo(338, 306, 320, 360, 306, 416);
    });
    ctx.strokeStyle = look.hairLight;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(392, 236);
    ctx.bezierCurveTo(460, 180, 560, 164, 640, 200);
    ctx.moveTo(430, 254);
    ctx.bezierCurveTo(510, 214, 590, 208, 664, 244);
    ctx.stroke();
  }
}

function drawBeard(ctx: Ctx, { look }: AiPresenter, chin: number) {
  ctx.globalAlpha = 0.88;
  shape(ctx, look.hair, () => {
    ctx.moveTo(320, 432);
    ctx.bezierCurveTo(328, 540, 366, 606, 434, 646 + chin);
    ctx.quadraticCurveTo(500, 684 + chin, 566, 646 + chin);
    ctx.bezierCurveTo(634, 606, 672, 540, 680, 432);
    ctx.bezierCurveTo(664, 500, 634, 520, 596, 512);
    ctx.bezierCurveTo(560, 494, 530, 496, 500, 506);
    ctx.bezierCurveTo(470, 496, 440, 494, 404, 512);
    ctx.bezierCurveTo(366, 520, 336, 500, 320, 432);
  });
  ctx.globalAlpha = 1;
}

function drawEyes(ctx: Ctx, { look }: AiPresenter, time: number) {
  const openness = eyeOpenness(time);
  const lookX = Math.sin(time * 0.7) * 3;
  for (const side of [-1, 1]) {
    const x = 500 + side * 82;
    const y = 404;
    if (openness > 0.15) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y, 36, 23 * openness, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFDFA';
      ctx.fill();
      ctx.clip();
      ellipse(ctx, x + lookX, y + 1, 18.5, 18.5, '#4A2A1A');
      ellipse(ctx, x + lookX, y + 1, 9.5, 9.5, '#120A08');
      ellipse(ctx, x + lookX + 6, y - 6, 5, 5, '#FFFFFF');
      ctx.restore();
    }
    // Upper lid; it comes down in a blink
    ctx.strokeStyle = '#1A100E';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 39, y + 3);
    ctx.quadraticCurveTo(x, y - 26 * (openness * 2 - 0.75), x + 39, y + 3);
    ctx.stroke();
    // Brow
    ctx.strokeStyle = look.hair;
    ctx.lineWidth = look.beard ? 14 : 10;
    ctx.beginPath();
    ctx.moveTo(x - 44, y - 50 + (side < 0 ? 4 : -4));
    ctx.quadraticCurveTo(x, y - 74, x + 44, y - 50 + (side < 0 ? -4 : 4));
    ctx.stroke();
    if (look.glasses) {
      ctx.strokeStyle = '#2B2320';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.roundRect(x - 58, y - 42, 116, 88, 34);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fill();
      ctx.stroke();
    }
  }
  if (look.glasses) {
    ctx.beginPath();
    ctx.moveTo(476, 398);
    ctx.quadraticCurveTo(500, 386, 524, 398);
    ctx.stroke();
  }
}

/** Lips, teeth and tongue for one mouth position. */
function drawMouth(ctx: Ctx, lips: string, { open, wide }: MouthFrame) {
  const x = 500;
  const y = 556;
  const half = 48 + wide * 22 - open * 6;
  const top = 6 + open * 12;
  const drop = open * 54;

  if (open < 0.06) {
    // Shut, with a small smile
    shape(ctx, lips, () => {
      ctx.moveTo(x - half, y - 12);
      ctx.quadraticCurveTo(x - 20, y - 13, x, y - 6);
      ctx.quadraticCurveTo(x + 20, y - 13, x + half, y - 12);
      ctx.quadraticCurveTo(x, y + 42, x - half, y - 12);
    });
    ctx.strokeStyle = 'rgba(70,20,18,0.75)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - half - 3, y - 14);
    ctx.quadraticCurveTo(x, y + 18, x + half + 3, y - 14);
    ctx.stroke();
    return;
  }

  shape(ctx, lips, () => {
    ctx.moveTo(x - half - 6, y);
    ctx.quadraticCurveTo(x - 20, y - top - 14, x, y - top - 5);
    ctx.quadraticCurveTo(x + 20, y - top - 14, x + half + 6, y);
    ctx.quadraticCurveTo(x + half * 0.78, y + drop + 20, x, y + drop + 22);
    ctx.quadraticCurveTo(x - half * 0.78, y + drop + 20, x - half - 6, y);
  });
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - half + 3, y);
  ctx.quadraticCurveTo(x, y - top * 1.35, x + half - 3, y);
  ctx.quadraticCurveTo(x + half * 0.74, y + drop + 6, x, y + drop + 8);
  ctx.quadraticCurveTo(x - half * 0.74, y + drop + 6, x - half + 3, y);
  ctx.closePath();
  ctx.fillStyle = '#4A1416';
  ctx.fill();
  ctx.clip();
  // Tongue, then the upper teeth
  ellipse(ctx, x, y + drop + 12, half * 0.62, 10 + open * 17, '#C5564F');
  ctx.beginPath();
  ctx.roundRect(x - half * 0.74, y - top - 10, half * 1.48, 15 + open * 13, 7);
  ctx.fillStyle = '#FFFDF8';
  ctx.fill();
  ctx.restore();
}

function drawPersonHead(ctx: Ctx, presenter: AiPresenter, { time, mouth }: PresenterPose) {
  const { look } = presenter;
  // Ears
  for (const side of [-1, 1]) {
    ellipse(ctx, 500 + side * 184, 430, 26, 42, look.skin);
    ellipse(ctx, 500 + side * 186, 432, 12, 24, look.skinShade);
  }
  const face = ctx.createRadialGradient(470, 380, 60, 500, 430, 290);
  face.addColorStop(0, look.skin);
  face.addColorStop(0.72, look.skin);
  face.addColorStop(1, look.skinShade);
  shape(ctx, face, () => facePath(ctx));

  // Cheeks
  ctx.save();
  ctx.beginPath();
  facePath(ctx);
  ctx.clip();
  ctx.globalAlpha = 0.13;
  for (const side of [-1, 1]) ellipse(ctx, 500 + side * 112, 492, 48, 34, look.lips);
  ctx.restore();

  if (look.beard) drawBeard(ctx, presenter, mouth.open * 8);

  // Nose
  ctx.strokeStyle = look.skinShade;
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(508, 412);
  ctx.quadraticCurveTo(516, 458, 528, 474);
  ctx.quadraticCurveTo(516, 494, 484, 486);
  ctx.stroke();

  drawMouth(ctx, look.lips, mouth);
  drawEyes(ctx, presenter, time);
  if (look.bindi) ellipse(ctx, 500, 338, 8, 8, '#B3261E');
  drawHairFront(ctx, presenter);
}

function drawRobot(ctx: Ctx, { look }: AiPresenter, { time, mouth }: PresenterPose) {
  // Antenna
  ctx.strokeStyle = look.skinShade;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(500, 214);
  ctx.lineTo(500, 132);
  ctx.stroke();
  ellipse(ctx, 500, 118, 26, 26, look.hair);
  ellipse(ctx, 492, 110, 8, 8, look.hairLight);
  // Side caps and head
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(500 + side * 246 - 28, 340, 56, 130, 22);
    ctx.fillStyle = look.hair;
    ctx.fill();
  }
  const head = ctx.createLinearGradient(0, 200, 0, 640);
  head.addColorStop(0, '#FFFFFF');
  head.addColorStop(1, look.skinShade);
  ctx.beginPath();
  ctx.roundRect(256, 206, 488, 424, 128);
  ctx.fillStyle = head;
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(302, 262, 396, 312, 88);
  ctx.fillStyle = '#0B1033';
  ctx.fill();
  // Eyes
  const openness = Math.max(0.12, eyeOpenness(time));
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(500 + side * 92 - 28, 374 - 40 * openness, 56, 80 * openness, 26 * openness);
    ctx.fillStyle = look.lips;
    ctx.fill();
  }
  // Mouth: a light that opens
  const half = 40 + mouth.wide * 24;
  const height = 12 + mouth.open * 62;
  ctx.beginPath();
  ctx.roundRect(500 - half, 492 - height / 2, half * 2, height, Math.min(half, height / 2));
  ctx.fillStyle = look.lips;
  ctx.fill();
}

/** Draws the presenter into the box whose top left corner is the current origin. */
export function drawPresenter(ctx: Ctx, presenter: AiPresenter, pose: PresenterPose) {
  const { time, mouth } = pose;
  const breath = Math.sin(time * 1.9) * 3;
  // A slow sway plus a small nod on louder words keeps the picture alive.
  const tilt = Math.sin(time * 0.9) * 0.018 + Math.sin(time * 2.3) * 0.006;
  const nod = Math.sin(time * 1.3) * 4 + mouth.open * 6;

  const head = (draw: () => void) => {
    ctx.save();
    ctx.translate(500, 660 + breath);
    ctx.rotate(tilt);
    ctx.translate(-500, -660 + nod);
    draw();
    ctx.restore();
  };

  ctx.save();
  ctx.lineJoin = 'round';
  head(() => drawHairBehind(ctx, presenter));
  ctx.save();
  ctx.translate(0, breath);
  drawBody(ctx, presenter);
  if (presenter.kind === 'robot') {
    ctx.beginPath();
    ctx.roundRect(436, 610, 128, 120, 20);
    ctx.fillStyle = presenter.look.skinShade;
    ctx.fill();
  } else {
    drawNeck(ctx, presenter);
  }
  ctx.restore();
  head(() =>
    presenter.kind === 'robot'
      ? drawRobot(ctx, presenter, pose)
      : drawPersonHead(ctx, presenter, pose)
  );
  ctx.restore();
}
