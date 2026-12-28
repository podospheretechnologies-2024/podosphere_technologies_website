import 'server-only';

const HEADER_BYTES = 44;

/** Puts a WAV header in front of raw 16-bit mono sound. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

/** Length in seconds, or null when the bytes are not a WAV file. */
export function wavSeconds(wav: Buffer): number | null {
  if (wav.byteLength < 12 || wav.toString('latin1', 0, 4) !== 'RIFF') return null;
  if (wav.toString('latin1', 8, 12) !== 'WAVE') return null;
  let bytesPerSecond = 0;
  let at = 12;
  while (at + 8 <= wav.byteLength) {
    const id = wav.toString('latin1', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 20 <= wav.byteLength) bytesPerSecond = wav.readUInt32LE(at + 16);
    if (id === 'data') {
      // A streamed file may carry a placeholder size, so never trust more than what is there.
      const bytes = Math.min(size, wav.byteLength - at - 8);
      return bytesPerSecond > 0 ? bytes / bytesPerSecond : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}
