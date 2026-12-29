/**
 * Splits text into the pieces a SentencePiece unigram model knows. Shortened TypeScript version of
 * `tokenizer.js` in pocket-tts-js (MIT, Copyright (c) 2026 vlapky).
 */
const SPACE = '▁';
const UNKNOWN_PENALTY = 10;
const BYTE_PIECE = /^<0x([0-9A-F]{2})>$/i;

interface Piece {
  text: string;
  score: number;
}

/** Reads the pieces (field 1) of a SentencePiece `ModelProto`. */
function readPieces(bytes: Uint8Array): Piece[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 1; ; shift *= 128) {
      const byte = bytes[at++];
      value += (byte & 0x7f) * shift;
      if (!(byte & 0x80)) return value;
    }
  };
  const skip = (wire: number) => {
    if (wire === 0) varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else at += varint();
  };
  const pieces: Piece[] = [];
  while (at < bytes.length) {
    const tag = varint();
    if (tag !== 0x0a) {
      skip(tag & 7);
      continue;
    }
    const end = varint() + at;
    const piece: Piece = { text: '', score: 0 };
    while (at < end) {
      const field = varint();
      if (field === 0x0a) {
        const length = varint();
        piece.text = new TextDecoder().decode(bytes.subarray(at, at + length));
        at += length;
      } else if (field === 0x15) {
        piece.score = view.getFloat32(at, true);
        at += 4;
      } else skip(field & 7);
    }
    pieces.push(piece);
  }
  return pieces;
}

/** The function that turns a text into token ids with the most likely split. */
export function loadTokenizer(model: Uint8Array): (text: string) => number[] {
  const pieces = readPieces(model);
  const ids = new Map(pieces.map(({ text }, id) => [text, id]));
  const byteIds = new Map<number, number>();
  let longest = 1;
  let lowest = 0;
  pieces.forEach(({ text, score }, id) => {
    const byte = BYTE_PIECE.exec(text);
    if (byte) byteIds.set(parseInt(byte[1], 16), id);
    longest = Math.max(longest, Array.from(text).length);
    lowest = Math.min(lowest, score);
  });

  return (text) => {
    const letters = Array.from(SPACE + text.replaceAll(' ', SPACE));
    const best: { score: number; from: number; id: number | null }[] = [
      { score: 0, from: 0, id: null },
    ];
    for (let from = 0; from < letters.length; from++) {
      const offer = (to: number, score: number, id: number | null) => {
        if (!best[to] || score > best[to].score) best[to] = { score, from, id };
      };
      // Keeps going past a letter the model does not know.
      offer(from + 1, best[from].score + lowest - UNKNOWN_PENALTY, null);
      let piece = '';
      for (let to = from + 1; to <= Math.min(letters.length, from + longest); to++) {
        piece += letters[to - 1];
        const id = ids.get(piece);
        if (id !== undefined) offer(to, best[from].score + pieces[id].score, id);
      }
    }
    const tokens: number[][] = [];
    for (let to = letters.length; to > 0; to = best[to].from) {
      const { from, id } = best[to];
      tokens.push(
        id !== null
          ? [id]
          : Array.from(new TextEncoder().encode(letters.slice(from, to).join('')))
              .map((byte) => byteIds.get(byte))
              .filter((byteId) => byteId !== undefined)
      );
    }
    return tokens.reverse().flat();
  };
}
