import type { VideoLook } from './draw-frame';
import { AI_LABEL, CLOSING_SECONDS, drawVideoFrame, VIDEO_SIZES } from './draw-frame';
import { analyzeVoice, type MouthFrame } from './analyze-voice';
import type { CaptionCue } from './captions';

export const VIDEO_FPS = 30;
const VIDEO_BITRATE = 6_000_000;
const AUDIO_BITRATE = 160_000;
const AUDIO_RATE = 48_000;
/** Silence after the last word. */
const TAIL_SECONDS = 0.7;
const SHUT: MouthFrame = { open: 0, wide: 0.5 };

export type BackdropFile = { kind: 'image'; blob: Blob } | { kind: 'clip'; blob: Blob };

export interface VideoPlan {
  look: VideoLook;
  /** The AI voice. Without one the clip keeps its own sound. */
  voice: AudioBuffer | null;
  captions: CaptionCue[];
  backdrop: BackdropFile | null;
  /** A real-looking presenter: the photo, and the video of it speaking once that is made. */
  person: { photo: Blob; clip: Blob | null } | null;
  /** Length of the clip, used when there is no voice. */
  clipSeconds: number;
}

export function planSeconds({ voice, clipSeconds, look }: VideoPlan): number {
  const spoken = voice ? voice.duration + TAIL_SECONDS : clipSeconds;
  return look.closing ? spoken + CLOSING_SECONDS : spoken;
}

export function mouthFrames(voice: AudioBuffer | null): MouthFrame[] {
  return voice ? analyzeVoice(voice.getChannelData(0), voice.sampleRate, VIDEO_FPS) : [];
}

export function mouthAt(frames: MouthFrame[], time: number): MouthFrame {
  return frames[Math.floor(time * VIDEO_FPS)] ?? SHUT;
}

/** The sound of the finished video: exactly as long as the picture, in the rate Instagram wants. */
async function finalSound(plan: VideoPlan, seconds: number): Promise<AudioBuffer | null> {
  let sound = plan.voice;
  if (!sound && plan.backdrop?.kind === 'clip') {
    const context = new OfflineAudioContext(2, 1, AUDIO_RATE);
    // A clip without a sound track cannot be decoded; the video is silent then.
    sound = await context.decodeAudioData(await plan.backdrop.blob.arrayBuffer()).catch(() => null);
  }
  if (!sound) return null;
  const context = new OfflineAudioContext(2, Math.ceil(seconds * AUDIO_RATE), AUDIO_RATE);
  const node = context.createBufferSource();
  node.buffer = sound;
  node.connect(context.destination);
  node.start();
  return context.startRendering();
}

/**
 * Puts the finished MP4 together in this browser, so the server has no video work to do. Runs as
 * fast as the computer can, not in real time.
 */
export async function renderVideo(
  plan: VideoPlan,
  onProgress: (share: number) => void,
  signal: AbortSignal
): Promise<Blob> {
  const media = await import('mediabunny');
  const { width, height } = VIDEO_SIZES[plan.look.shape];
  if (
    typeof VideoEncoder === 'undefined' ||
    !(await media.canEncodeVideo('avc', { width, height, bitrate: VIDEO_BITRATE }))
  ) {
    throw new Error('This browser cannot make MP4 videos. Use Google Chrome or Edge on a computer.');
  }
  if (!(await media.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE }))) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('This browser cannot draw the video.');

  const seconds = planSeconds(plan);
  const frames = Math.round(seconds * VIDEO_FPS);
  const mouth = mouthFrames(plan.voice);
  const image = plan.backdrop?.kind === 'image' ? await createImageBitmap(plan.backdrop.blob) : null;

  const speaking = plan.person?.clip ?? null;
  const clipBlob = speaking ?? (plan.backdrop?.kind === 'clip' ? plan.backdrop.blob : null);
  const input = clipBlob
    ? new media.Input({ formats: media.ALL_FORMATS, source: new media.BlobSource(clipBlob) })
    : null;
  const track = (await input?.getPrimaryVideoTrack()) ?? null;
  if (input && !track) throw new Error('The clip could not be read.');
  const sink = track ? new media.CanvasSink(track, { poolSize: 3 }) : null;
  const clipLength = track ? await track.computeDuration() : 0;
  // A voice longer than the clip starts the clip again. A clip on its own and a speaking presenter
  // end on their last picture.
  const clipTime = (time: number) =>
    plan.voice && !speaking && clipLength > 0 ? time % clipLength : Math.min(time, clipLength - 0.001);
  const clipFrames = sink?.canvasesAtTimestamps(
    Array.from({ length: frames }, (_, frame) => Math.max(0, clipTime(frame / VIDEO_FPS)))
  );
  let moving: HTMLCanvasElement | OffscreenCanvas | null = null;
  const asPicture = (source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap | null) =>
    source && { image: source, width: source.width, height: source.height };

  const target = new media.BufferTarget();
  const output = new media.Output({
    format: new media.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  const picture = new media.CanvasSource(canvas, {
    codec: 'avc',
    bitrate: VIDEO_BITRATE,
    keyFrameInterval: 2,
  });
  output.setMetadataTags({ comment: AI_LABEL });
  output.addVideoTrack(picture, { frameRate: VIDEO_FPS });
  const sound = await finalSound(plan, seconds);
  const soundSource = sound
    ? new media.AudioBufferSource({ codec: 'aac', bitrate: AUDIO_BITRATE })
    : null;
  if (soundSource) output.addAudioTrack(soundSource);

  try {
    await output.start();
    if (sound && soundSource) {
      await soundSource.add(sound);
      soundSource.close();
    }
    for (let frame = 0; frame < frames; frame++) {
      signal.throwIfAborted();
      const time = frame / VIDEO_FPS;
      // A gap in the clip keeps the picture before it.
      moving = (await clipFrames?.next())?.value?.canvas ?? moving;
      drawVideoFrame(ctx, {
        look: plan.look,
        time,
        seconds,
        mouth: mouthAt(mouth, time),
        captions: plan.captions,
        backdrop: asPicture(speaking ? image : (moving ?? image)),
        person: speaking ? asPicture(moving) : null,
      });
      await picture.add(time, 1 / VIDEO_FPS);
      if (frame % 10 === 0) onProgress(frame / frames);
    }
    signal.throwIfAborted();
    picture.close();
    await output.finalize();
    signal.throwIfAborted();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    await clipFrames?.return();
    input?.dispose();
    image?.close();
  }
  if (!target.buffer) throw new Error('The video could not be put together.');
  onProgress(1);
  return new Blob([target.buffer], { type: 'video/mp4' });
}
