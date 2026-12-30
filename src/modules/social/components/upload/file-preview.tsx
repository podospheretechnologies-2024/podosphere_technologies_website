'use client';

import { File as FileIcon, FileText, Play } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatFileSize } from '../../lib/media.client';

type SourceElement = HTMLImageElement | HTMLVideoElement | HTMLIFrameElement;

/** Shows a file of this computer in an element. The address is given back when the element goes. */
function useFileSource(file: File, hash = '') {
  return useCallback(
    (element: SourceElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(file);
      element.setAttribute('src', url + hash);
      return () => URL.revokeObjectURL(url);
    },
    [file, hash]
  );
}

const isPdf = (file: File) => file.type === 'application/pdf';

/** Name and size, for a file the browser cannot show. */
function FileCard({ file, children }: { file: File; children?: ReactNode }) {
  const Icon = isPdf(file) ? FileText : FileIcon;
  return (
    <div className="border-border bg-surface flex max-w-full flex-col items-center gap-3 rounded-2xl border px-8 py-8 text-center">
      <Icon aria-hidden className="text-muted-foreground size-14" strokeWidth={1.25} />
      <div className="min-w-0">
        <p className="font-medium [overflow-wrap:anywhere]">{file.name}</p>
        <p className="text-muted-foreground text-sm">{formatFileSize(file.size)}</p>
      </div>
      {children}
    </div>
  );
}

const WIDE = '(min-width: 640px)';

/** A computer whose browser has its own PDF viewer. Phones show only the first page, or nothing. */
function useShowsPdf(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => navigator.pdfViewerEnabled && window.matchMedia(WIDE).matches,
    () => false
  );
}

function PdfPreview({ file }: { file: File }) {
  const source = useFileSource(file, '#toolbar=0&navpanes=0&view=FitH');
  const shows = useShowsPdf();
  if (!shows) return <FileCard file={file} />;
  return (
    <div className="flex h-full w-full flex-col gap-2">
      <p className="text-muted-foreground shrink-0 text-center text-sm">
        <span className="text-foreground font-medium [overflow-wrap:anywhere]">{file.name}</span>
        {' · '}
        {formatFileSize(file.size)}
      </p>
      <iframe
        ref={source}
        title={`Pages of ${file.name}`}
        className="border-border min-h-0 w-full flex-1 rounded-lg border bg-white"
      />
    </div>
  );
}

function PicturePreview({ file }: { file: File }) {
  const source = useFileSource(file);
  const [broken, setBroken] = useState(false);
  if (broken) return <FileCard file={file} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a file of this computer
    <img
      ref={source}
      alt={file.name}
      draggable={false}
      onError={() => setBroken(true)}
      className="max-h-full max-w-full rounded-lg object-contain"
    />
  );
}

function VideoPreview({ file }: { file: File }) {
  const source = useFileSource(file);
  return (
    <video
      ref={source}
      controls
      playsInline
      preload="metadata"
      aria-label={file.name}
      className="max-h-full max-w-full rounded-lg"
    />
  );
}

/** One file, large. Give it the id of the file as its key. */
export function FilePreview({ file, children }: { file: File; children?: ReactNode }) {
  // With something to say about it, e.g. why it cannot be used, the card says it.
  if (children) return <FileCard file={file}>{children}</FileCard>;
  if (file.type.startsWith('image/')) return <PicturePreview file={file} />;
  if (file.type.startsWith('video/')) return <VideoPreview file={file} />;
  if (isPdf(file)) return <PdfPreview file={file} />;
  return <FileCard file={file} />;
}

function PictureThumb({ file }: { file: File }) {
  const source = useFileSource(file);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a file of this computer
    <img
      ref={source}
      alt=""
      decoding="async"
      draggable={false}
      className="size-full object-cover text-transparent"
    />
  );
}

function VideoThumb({ file }: { file: File }) {
  // Without a moment to jump to, phones show an empty box instead of a frame.
  const source = useFileSource(file, '#t=0.1');
  return (
    <>
      <video ref={source} muted playsInline preload="metadata" className="size-full object-cover" />
      <Play aria-hidden className="absolute bottom-1 left-1 size-3 fill-white text-white" />
    </>
  );
}

/** One file, small. Fills a `relative` box. */
export function FileThumb({ file }: { file: File }) {
  if (file.type.startsWith('image/')) return <PictureThumb file={file} />;
  if (file.type.startsWith('video/')) return <VideoThumb file={file} />;
  const Icon = isPdf(file) ? FileText : FileIcon;
  return (
    <span className="text-muted-foreground flex size-full flex-col items-center justify-center gap-0.5 px-1">
      <Icon aria-hidden className="size-5" />
      <span className="w-full truncate text-center text-[9px]">{file.name}</span>
    </span>
  );
}
