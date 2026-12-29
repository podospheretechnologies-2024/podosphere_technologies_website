/** A mono 16-bit WAV file, with silence at the end so that it lasts `seconds`. */
export function wavFile(samples: Float32Array, sampleRate: number, seconds = 0): Blob {
  const length = Math.max(samples.length, Math.ceil(seconds * sampleRate));
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (offset: number, value: string) =>
    [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
