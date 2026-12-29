import { drawSubtitles, type SubtitleLook } from './draw-subtitles';
import { mixSound, SOUND_RATE, type SoundMix } from './mix-sound';
import type { SubtitleCue } from './subtitles';

/** Fixed, because Facebook does not take reels with a changing frame rate. */
const FPS = 30;
const AUDIO_BITRATE = 160_000;
/** A full HD reel gets 8 Mbit/s, smaller ones their share. */
const BITS_PER_PIXEL = 8_000_000 / (1080 * 1920);
const MIN_BITRATE = 2_000_000;
const LONGEST_SIDE = 1920;
export const MAX_EDIT_SECONDS = 5 * 60;

export interface VideoEdit {
  video: Blob;
  cues: SubtitleCue[];
  look: SubtitleLook;
  sound: SoundMix;
}

function outputSize(width: number, height: number) {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  // H.264 takes even sizes only.
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/**
 * Makes the new MP4 in this browser, so the server has no video work to do. As fast as the computer
 * can, not in real time.
 */
export async function renderEdit(
  { video, cues, look, sound }: VideoEdit,
  onProgress: (share: number) => void,
  signal: AbortSignal
): Promise<Blob> {
  const media = await import('mediabunny');
  const input = new media.Input({
    formats: media.ALL_FORMATS,
    source: new media.BlobSource(video),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      throw new Error('This browser cannot read the video. Use Google Chrome on a computer.');
    }
    const seconds = await track.computeDuration();
    if (seconds > MAX_EDIT_SECONDS) {
      throw new Error(`The video can be at most ${MAX_EDIT_SECONDS / 60} minutes long.`);
    }
    const { width, height } = outputSize(
      await track.getDisplayWidth(),
      await track.getDisplayHeight()
    );
    const bitrate = Math.max(MIN_BITRATE, Math.round(width * height * BITS_PER_PIXEL));
    if (
      typeof VideoEncoder === 'undefined' ||
      !(await media.canEncodeVideo('avc', { width, height, bitrate }))
    ) {
      throw new Error(
        'This browser cannot make MP4 videos. Use Google Chrome or Edge on a computer.'
      );
    }
    if (!(await media.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SOUND_RATE }))) {
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      registerAacEncoder();
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser cannot draw the video.');

    const target = new media.BufferTarget();
    const output = new media.Output({
      format: new media.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });
    const picture = new media.CanvasSource(canvas, {
      codec: 'avc',
      bitrate,
      keyFrameInterval: 2,
    });
    output.addVideoTrack(picture, { frameRate: FPS });
    const mixed = await mixSound(sound, seconds);
    const soundSource = mixed
      ? new media.AudioBufferSource({ codec: 'aac', bitrate: AUDIO_BITRATE })
      : null;
    if (soundSource) output.addAudioTrack(soundSource);

    const frames = Math.max(1, Math.round(seconds * FPS));
    const sink = new media.CanvasSink(track, { width, height, fit: 'fill', poolSize: 3 });
    const first = await track.getFirstTimestamp();
    const pictures = sink.canvasesAtTimestamps(
      Array.from({ length: frames }, (_, frame) =>
        Math.max(first, Math.min(frame / FPS, seconds - 0.001))
      )
    );
    let behind: CanvasImageSource | null = null;
    try {
      await output.start();
      if (mixed && soundSource) {
        await soundSource.add(mixed);
        soundSource.close();
      }
      for (let frame = 0; frame < frames; frame++) {
        signal.throwIfAborted();
        const time = frame / FPS;
        // A gap in the video keeps the picture before it.
        behind = (await pictures.next()).value?.canvas ?? behind;
        if (behind) ctx.drawImage(behind, 0, 0, width, height);
        drawSubtitles(ctx, { width, height, time, cues }, look);
        await picture.add(time, 1 / FPS);
        if (frame % 10 === 0) onProgress(frame / frames);
      }
      picture.close();
      await output.finalize();
      signal.throwIfAborted();
    } catch (error) {
      await output.cancel().catch(() => undefined);
      throw error;
    } finally {
      await pictures.return();
    }
    if (!target.buffer) throw new Error('The video could not be put together.');
    onProgress(1);
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}
