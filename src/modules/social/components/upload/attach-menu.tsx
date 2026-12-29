'use client';

import { FileText, ImageIcon, Paperclip } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { MenuButton, MenuItem } from '../inbox/menu-button';

export interface AttachChoice {
  kind: 'media' | 'document';
  label: string;
  /** For the file window of the browser: the types it offers. */
  accept: string;
  onFiles: (files: File[]) => void;
}

const ICONS: Record<AttachChoice['kind'], ReactNode> = {
  media: <ImageIcon aria-hidden className="size-4" />,
  document: <FileText aria-hidden className="size-4" />,
};

/** The paperclip: what to add, then the file window of the browser, with many files at once. */
export function AttachMenu({
  choices,
  disabled,
  text = 'Attach',
}: {
  choices: AttachChoice[];
  disabled?: boolean;
  text?: string;
}) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  return (
    <fieldset
      disabled={disabled}
      // Escape closes the menu, not the dialog around it as well.
      onKeyDownCapture={(event) => {
        const isOpen = event.currentTarget.querySelector('[aria-expanded="true"]');
        if (event.key === 'Escape' && isOpen) event.preventDefault();
      }}
      className="min-w-0 disabled:opacity-50"
    >
      <MenuButton
        label="Attach files"
        icon={<Paperclip aria-hidden className="size-4" />}
        text={text}
        align="left"
        side="top"
      >
        {choices.map(({ kind, label }, index) => (
          <MenuItem key={kind} onClick={() => inputs.current[index]?.click()}>
            <span className="flex items-center gap-2.5">
              {ICONS[kind]}
              {label}
            </span>
          </MenuItem>
        ))}
      </MenuButton>
      {choices.map(({ kind, label, accept, onFiles }, index) => (
        <input
          key={kind}
          ref={(input) => {
            inputs.current[index] = input;
          }}
          type="file"
          multiple
          hidden
          aria-label={label}
          accept={accept}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length > 0) onFiles(files);
          }}
        />
      ))}
    </fieldset>
  );
}
