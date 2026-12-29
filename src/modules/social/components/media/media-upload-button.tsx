'use client';

import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { getAllowedMimeTypes, MEDIA_FILES_AT_ONCE, MEDIA_FORMAT_OPTIONS } from '../../config/media';
import { useUploadClientId } from '../../hooks/use-client-scope';
import { useFileDrop } from '../../hooks/use-file-drop';
import { uploadMediaFile, validateMediaFile } from '../../lib/media.client';
import type { MediaFormat, MediaItem } from '../../types/media';
import { DropOverlay } from '../upload/drop-overlay';
import { UploadTray } from '../upload/upload-tray';

interface MediaUploadButtonProps {
  format: MediaFormat;
  /** Tag uploads to this client (used under "All clients"). */
  clientId?: string | null;
  onUploaded: (format: MediaFormat) => void;
}

/** Many files for the media library. Nothing is uploaded before the button in the tray. */
export function MediaUploadButton({ format, clientId, onUploaded }: MediaUploadButtonProps) {
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const uploaded = useRef(0);
  const uploadFor = useUploadClientId(clientId);
  const [files, setFiles] = useState<File[] | null>(null);
  const dropping = useFileDrop({ area, enabled: !files, onFiles: open });
  const accept = getAllowedMimeTypes(format).join(',');
  const label = MEDIA_FORMAT_OPTIONS.find((option) => option.value === format)?.label ?? 'Media';

  function open(picked: File[]) {
    uploaded.current = 0;
    setFiles(picked);
  }

  return (
    <div ref={area}>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Files to upload"
        accept={accept}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (picked.length > 0) open(picked);
        }}
      />
      <Button onClick={() => input.current?.click()}>
        <Upload aria-hidden className="size-4" />
        Upload {label.toLowerCase()}
      </Button>
      <DropOverlay
        shown={dropping}
        text={`Drop files here to upload them as ${label.toLowerCase()}`}
      />
      {files && (
        <UploadTray<MediaItem>
          title={`Upload to the media library as ${label.toLowerCase()}`}
          initialFiles={files}
          accept={accept}
          startOn="send"
          max={MEDIA_FILES_AT_ONCE}
          problem={(file) => validateMediaFile(file, format)}
          upload={async (file, options) => {
            const media = await uploadMediaFile(file, format, uploadFor, undefined, options);
            uploaded.current += 1;
            return media;
          }}
          sendLabel={(count) => (count > 1 ? `Upload ${count} files` : 'Upload')}
          onSend={() => undefined}
          onClose={() => {
            setFiles(null);
            // Also after giving up: some may be in the library already.
            if (uploaded.current > 0) onUploaded(format);
          }}
        />
      )}
    </div>
  );
}
