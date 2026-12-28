'use client';

import { Paperclip } from 'lucide-react';
import { useRef } from 'react';
import { INBOX_FILE_TYPES, INBOX_FILES_MAX } from '../../config/inbox';
import { platformName, replyFileProblem, uploadInboxFile } from '../../lib/inbox.client';
import type { InboxThreadDetail, InboxUploadedFile } from '../../types/inbox';
import { UploadTray, type PartlySent, type TrayCaption } from '../upload/upload-tray';

/** The paperclip next to the text box. */
export function AttachButton({
  onPick,
  disabled,
  blockedReason,
}: {
  onPick: (picked: File[]) => void;
  disabled: boolean;
  /** Why no file can go in this chat now, or null. */
  blockedReason: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = blockedReason ?? 'Attach photos, videos or PDFs';
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={INBOX_FILE_TYPES.join(',')}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = '';
          if (picked.length > 0) onPick(picked);
        }}
      />
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled || blockedReason !== null}
        onClick={() => inputRef.current?.click()}
        className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Paperclip className="size-4" aria-hidden />
      </button>
    </>
  );
}

/**
 * Files for a private message in one chat. They upload at once, but go to the person only with Send.
 * The chat cannot be left without closing the tray, and that asks first.
 */
export function ReplyFilesTray({
  chat,
  files,
  caption,
  warning,
  blockedReason,
  sendLabel,
  onSend,
  onClose,
}: {
  chat: InboxThreadDetail;
  files: File[];
  caption: TrayCaption;
  /** About the text, e.g. that it is too long. */
  warning: string | null;
  /** Why no file can go now. It can change while the tray is open. */
  blockedReason: string | null;
  sendLabel: string;
  onSend: (uploaded: InboxUploadedFile[]) => Promise<PartlySent<InboxUploadedFile> | void>;
  onClose: () => void;
}) {
  const person = chat.contactName ?? 'this person';
  return (
    <UploadTray<InboxUploadedFile>
      title={`Send to ${person} on ${platformName(chat.platform)}`}
      initialFiles={files}
      accept={INBOX_FILE_TYPES.join(',')}
      max={INBOX_FILES_MAX}
      // Up to 25 MB each, and the server opens large photos to make them smaller.
      atOnce={1}
      problem={replyFileProblem}
      upload={(file, options) => uploadInboxFile(chat.id, file, options)}
      remark={(file, uploaded) =>
        // Said before Send, which can be pressed before the server had its say.
        uploaded || file.type !== 'image/gif' || chat.platform !== 'instagram'
          ? (uploaded?.note ?? null)
          : 'This GIF goes out as a still picture.'
      }
      caption={caption}
      options={() => warning && <p className="text-warning text-xs">{warning}</p>}
      notReady={() => blockedReason}
      sendLabel={() => sendLabel}
      onSend={onSend}
      onClose={onClose}
    />
  );
}
