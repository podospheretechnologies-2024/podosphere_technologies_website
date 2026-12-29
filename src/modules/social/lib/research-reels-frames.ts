/** Wide enough for a sharp picture of 72 px on a phone. */
const WIDTH = 144;

/**
 * One small picture per time, drawn in this browser from the private video. Only the parts of the
 * file that are needed are loaded, one picture after the other, so a phone stays quick. `onFrame`
 * gets an address that the caller has to give back with `URL.revokeObjectURL`. Without support in
 * the browser nothing comes, and the words have to do.
 */
export async function drawFrames(
  url: string,
  times: readonly number[],
  onFrame: (index: number, picture: string) => void,
  signal: AbortSignal
): Promise<void> {
  if (typeof VideoDecoder === 'undefined') return;
  const media = await import('mediabunny');
  if (signal.aborted) return;
  const input = new media.Input({
    formats: [media.MP4],
    source: new media.UrlSource(new URL(url, window.location.href)),
  });
  const stop = () => input.dispose();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return;
    const sink = new media.CanvasSink(track, { width: WIDTH, poolSize: 1 });
    let index = 0;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (signal.aborted) return;
      const picture = frame && (await toPicture(frame.canvas));
      if (signal.aborted) return;
      if (picture) onFrame(index, URL.createObjectURL(picture));
      index += 1;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    if (!signal.aborted) input.dispose();
  }
}

function toPicture(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob | null> {
  const type = 'image/jpeg';
  const quality = 0.75;
  return 'convertToBlob' in canvas
    ? canvas.convertToBlob({ type, quality })
    : new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
