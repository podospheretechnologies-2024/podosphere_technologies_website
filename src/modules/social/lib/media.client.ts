import { mutate } from 'swr';
import { apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import {
  DEFAULT_MEDIA_FORMAT,
  getAllowedMimeTypes,
  getMediaMaxSize,
  MEDIA_ALLOWED_MIME_TYPES,
  MEDIA_FORMAT_VIDEO_ONLY,
  type MediaMimeType,
} from '../config/media';
import { MEDIA_API_ROUTE } from '../hooks/use-media-library';
import type { MediaFormat, MediaItem } from '../types/media';
import { UNSUPPORTED_FILE_HELP, unsupportedByName } from './unsupported-file';

function isAllowedMimeType(type: string): type is MediaMimeType {
  return (MEDIA_ALLOWED_MIME_TYPES as readonly string[]).includes(type);
}

// Quick feedback in the browser; the server re-checks the real file content.
export function validateMediaFile(
  file: File,
  format: MediaFormat = DEFAULT_MEDIA_FORMAT
): string | null {
  const known = unsupportedByName(file);
  if (known) {
    return `${file.name}: ${UNSUPPORTED_FILE_HELP[known]}`;
  }
  if (!isAllowedMimeType(file.type)) {
    return `${file.name}: this file type cannot be used. Upload a JPG or PNG picture, or an MP4 video.`;
  }
  if (!getAllowedMimeTypes(format).includes(file.type)) {
    return MEDIA_FORMAT_VIDEO_ONLY[format]
      ? `${file.name}: reels must be MP4 videos`
      : `${file.name}: unsupported file type`;
  }
  if (file.size > getMediaMaxSize(file.type)) {
    const limit = formatFileSize(getMediaMaxSize(file.type));
    return `${file.name}: the file is ${formatFileSize(file.size)}, the limit is ${limit}.`;
  }
  return null;
}

export function uploadMediaFile(
  file: File,
  format: MediaFormat = DEFAULT_MEDIA_FORMAT,
  clientId?: string | null,
  /** The library file that this one was made from. */
  sourceId?: string,
  options?: UploadOptions
): Promise<MediaItem> {
  return uploadFile<MediaItem>(
    MEDIA_API_ROUTE,
    file,
    {
      'X-File-Name': encodeURIComponent(file.name.toWellFormed()),
      'X-Media-Format': format,
      ...(clientId ? { 'X-Client-Id': clientId } : {}),
      ...(sourceId ? { 'X-Source-Media-Id': sourceId } : {}),
    },
    options
  );
}

export function deleteMediaItem(id: string): Promise<void> {
  return apiFetch<void>(`${MEDIA_API_ROUTE}/${id}`, { method: 'DELETE' });
}

// Refreshes every cached media page, e.g. after a file was added outside the library.
export function revalidateMediaLibrary(): Promise<unknown> {
  return mutate((key) => {
    if (typeof key === 'string') return key.startsWith(MEDIA_API_ROUTE);
    if (Array.isArray(key) && typeof key[0] === 'string') return key[0].startsWith(MEDIA_API_ROUTE);
    return false;
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
