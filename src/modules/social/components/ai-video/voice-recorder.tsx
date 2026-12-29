'use client';

import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { AI_VOICE_SAMPLE_MAX_SECONDS } from '../../config/ai-media';

/** Records with the microphone. There is no way to add a file: a voice has to be spoken here. */
export function VoiceRecorder({
  disabled,
  onRecorded,
  onError,
}: {
  disabled: boolean;
  onRecorded: (recording: Blob) => void;
  onError: (message: string) => void;
}) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);
  const recording = seconds !== null;

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((now) => (now ?? 0) + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (seconds !== null && seconds >= AI_VOICE_SAMPLE_MAX_SECONDS) recorder.current?.stop();
  }, [seconds]);
  // Leaving switches the microphone off, and a half recording counts for nothing.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function start() {
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true },
      });
      if (gone.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const parts: Blob[] = [];
      const current = new MediaRecorder(stream, { audioBitsPerSecond: 128_000 });
      current.ondataavailable = ({ data }) => parts.push(data);
      current.onstop = () => {
        if (gone.current) return;
        stream.getTracks().forEach((track) => track.stop());
        setSeconds(null);
        onRecorded(new Blob(parts, { type: current.mimeType }));
      };
      recorder.current = current;
      current.start();
      setSeconds(0);
    } catch {
      onError('The microphone is not available. Allow it for this page and try again.');
    } finally {
      setStarting(false);
    }
  }

  return recording ? (
    <Button variant="secondary" onClick={() => recorder.current?.stop()}>
      <Square className="size-4" />
      Stop ({seconds} s)
    </Button>
  ) : (
    <Button variant="secondary" disabled={disabled || starting} onClick={() => void start()}>
      <Mic className="size-4" />
      Record
    </Button>
  );
}
