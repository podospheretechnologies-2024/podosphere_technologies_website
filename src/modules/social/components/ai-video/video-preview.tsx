'use client';

import { Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { drawVideoFrame, VIDEO_SIZES } from '../../lib/ai-video/draw-frame';
import { mouthAt, mouthFrames, planSeconds, type VideoPlan } from '../../lib/ai-video/render-video';

/** Moment shown while the preview stands still: the headline is in and a caption is up. */
const STILL_SECOND = 1;

/** The finished look, live. Drawn by the same function as the saved file. */
export function VideoPreview({
  plan,
  picture,
  clipUrl,
  photo,
}: {
  plan: VideoPlan;
  picture: ImageBitmap | null;
  clipUrl: string | null;
  /** The real-looking presenter, who stands still until the video is made. */
  photo: ImageBitmap | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clipRef = useRef<HTMLVideoElement>(null);
  // The plan that is playing: any change in the form stops the sound instead of starting it again.
  const [playingPlan, setPlayingPlan] = useState<VideoPlan | null>(null);
  const playing = playingPlan === plan;
  const mouth = useMemo(() => mouthFrames(plan.voice), [plan.voice]);
  const { width, height } = VIDEO_SIZES[plan.look.shape];
  const hasSound = plan.voice !== null || clipUrl !== null;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d', { alpha: false });
    if (!ctx) return;
    const clip = clipUrl ? clipRef.current : null;
    const seconds = planSeconds(plan);

    const draw = (time: number) => {
      const clipReady = clip && clip.readyState >= 2;
      drawVideoFrame(ctx, {
        look: plan.look,
        time,
        seconds,
        mouth: mouthAt(mouth, time),
        captions: plan.captions,
        backdrop: clipReady
          ? { image: clip, width: clip.videoWidth, height: clip.videoHeight }
          : picture
            ? { image: picture, width: picture.width, height: picture.height }
            : null,
        person: photo && { image: photo, width: photo.width, height: photo.height },
      });
    };

    if (!playing) {
      const still = () => draw(STILL_SECOND);
      still();
      // Fonts and the clip's first picture can arrive after the first drawing.
      void document.fonts.ready.then(still);
      clip?.addEventListener('loadeddata', still);
      clip?.addEventListener('seeked', still);
      return () => {
        clip?.removeEventListener('loadeddata', still);
        clip?.removeEventListener('seeked', still);
      };
    }

    const audio = new AudioContext();
    const startedAt = audio.currentTime;
    if (plan.voice) {
      const source = audio.createBufferSource();
      source.buffer = plan.voice;
      source.connect(audio.destination);
      source.start();
    }
    if (clip) {
      clip.currentTime = 0;
      clip.muted = plan.voice !== null;
      clip.loop = plan.voice !== null;
      void clip.play().catch(() => undefined);
    }
    let handle = 0;
    const tick = () => {
      const time = audio.currentTime - startedAt;
      if (time >= seconds) {
        setPlayingPlan(null);
        return;
      }
      draw(time);
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(handle);
      clip?.pause();
      void audio.close();
    };
  }, [plan, picture, clipUrl, photo, playing, mouth]);

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        role="img"
        aria-label={`Preview of the video. ${plan.look.headline.replaceAll('*', '')}`}
        className={
          plan.look.shape === 'portrait'
            ? 'border-border mx-auto max-h-[34rem] w-auto max-w-full rounded-xl border'
            : 'border-border w-full rounded-xl border'
        }
      />
      {clipUrl && (
        <video ref={clipRef} src={clipUrl} playsInline preload="auto" muted className="hidden" />
      )}
      <div className="flex justify-center">
        <Button
          variant="secondary"
          size="sm"
          disabled={!hasSound}
          onClick={() => setPlayingPlan(playing ? null : plan)}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          {playing ? 'Stop' : 'Play preview'}
        </Button>
      </div>
    </div>
  );
}
