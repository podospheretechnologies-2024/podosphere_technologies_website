'use client';

import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { uploadFile } from '@/shared/lib/upload';
import { MEDIA_ALLOWED_MIME_TYPES, MEDIA_FILES_AT_ONCE } from '../../config/media';
import { useFileDrop } from '../../hooks/use-file-drop';
import { validateMediaFile } from '../../lib/media.client';
import { portalPdfHelp } from '../../lib/unsupported-file';
import { DropOverlay } from '../upload/drop-overlay';
import { UploadTray } from '../upload/upload-tray';

/** The usual help tells the agency where a PDF goes. A client has no such place. */
export function portalMediaProblem(file: File, chatOpen: boolean): string | null {
  return portalPdfHelp(file, chatOpen) ?? validateMediaFile(file);
}

/** Pictures and videos from the client, many at once. */
export function PortalMediaUpload({
  chatOpen,
  onUploaded,
}: {
  /** The client can write in the Chat tab. */
  chatOpen: boolean;
  onUploaded: () => Promise<void>;
}) {
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const dropping = useFileDrop({ area, enabled: !files, onFiles: setFiles });
  const accept = MEDIA_ALLOWED_MIME_TYPES.join(',');

  return (
    <div ref={area} className="flex w-full flex-col gap-1 sm:w-auto sm:items-end">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Photos and videos to upload"
        accept={accept}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (picked.length > 0) setFiles(picked);
        }}
      />
      <Button
        variant="secondary"
        className="h-11 w-full sm:w-auto"
        onClick={() => input.current?.click()}
      >
        <Upload aria-hidden className="size-4" />
        Upload photos and videos
      </Button>
      <p className="text-muted-foreground hidden text-xs sm:block">Or drop them on this page.</p>
      <DropOverlay shown={dropping} />
      {files && (
        <UploadTray<{ id: string }>
          title="Upload photos and videos"
          initialFiles={files}
          accept={accept}
          startOn="send"
          max={MEDIA_FILES_AT_ONCE}
          problem={(file) => portalMediaProblem(file, chatOpen)}
          upload={(file, options) =>
            uploadFile(
              '/api/portal/brand/media',
              file,
              { 'X-File-Name': encodeURIComponent(file.name.toWellFormed()) },
              options
            )
          }
          sendLabel={(count) => (count > 1 ? `Upload ${count} files` : 'Upload')}
          onSend={() => undefined}
          onClose={() => {
            setFiles(null);
            void onUploaded();
          }}
        />
      )}
    </div>
  );
}
