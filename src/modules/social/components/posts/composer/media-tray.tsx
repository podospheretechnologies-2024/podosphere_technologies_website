'use client';

import {
  DEFAULT_MEDIA_FORMAT,
  MEDIA_ALLOWED_MIME_TYPES,
  POST_FILE_INPUT_TYPES,
} from '../../../config/media';
import { useUploadClientId } from '../../../hooks/use-client-scope';
import {
  revalidateMediaLibrary,
  uploadMediaFile,
  validateMediaFile,
} from '../../../lib/media.client';
import { unsupportedByName } from '../../../lib/unsupported-file';
import type { MediaItem } from '../../../types/media';
import { UploadTray, type TrayCaption } from '../../upload/upload-tray';

export interface MediaTrayProps {
  files: File[];
  /** How many more files the post can have. */
  max: number;
  /** The client the post is for, so that uploads belong to them. */
  clientId?: string | null;
  onlyPictures?: boolean;
  caption?: TrayCaption;
  sendLabel: (count: number) => string;
  /** Where PDFs can go instead. */
  onPdfs?: (files: File[], nothingElse: boolean) => void;
  onSend: (media: MediaItem[]) => void;
  onClose: () => void;
}

/** Files for a post. They go into the media library as they upload, like every file of a post. */
export function MediaTray({
  files,
  max,
  clientId,
  onlyPictures,
  caption,
  sendLabel,
  onPdfs,
  onSend,
  onClose,
}: MediaTrayProps) {
  const uploadFor = useUploadClientId(clientId);
  return (
    <UploadTray<MediaItem>
      title={onlyPictures ? 'Upload a picture' : 'Add pictures or videos'}
      initialFiles={files}
      accept={
        onlyPictures
          ? MEDIA_ALLOWED_MIME_TYPES.filter((type) => type.startsWith('image/')).join(',')
          : POST_FILE_INPUT_TYPES
      }
      max={max}
      problem={(file) =>
        validateMediaFile(file) ??
        (onlyPictures && !file.type.startsWith('image/')
          ? 'Only a picture can be used here.'
          : null)
      }
      upload={(file, options) => uploadMediaFile(file, DEFAULT_MEDIA_FORMAT, uploadFor, undefined, options)}
      sendLabel={sendLabel}
      caption={caption}
      elsewhere={
        onPdfs && {
          label: (count) =>
            count > 1
              ? `Add ${count} PDFs to Documents for approval`
              : 'Add to Documents for approval',
          fits: (file) => unsupportedByName(file) === 'pdf',
          onFiles: onPdfs,
        }
      }
      onSend={onSend}
      onClose={() => {
        // Also after giving up: what was uploaded is in the library.
        void revalidateMediaLibrary();
        onClose();
      }}
    />
  );
}
