import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CHAT_FILE_MAX_SIZE, CHAT_MAX_FILES } from '../../config/client-chat';
import { chatFileProblem } from '../../lib/client-chat.client';
import { documentFileProblem, titleFromFile } from '../../lib/client-documents.client';
import { portalMediaProblem } from '../portal/portal-media-upload';
import { UploadTray } from './upload-tray';

const file = (name: string, type = 'image/jpeg', size = 1) =>
  new File([new Uint8Array(size)], name, { type });

function tray(files: File[], max = CHAT_MAX_FILES) {
  const upload = vi.fn();
  const out = renderToStaticMarkup(
    createElement(UploadTray<string>, {
      title: 'Send files',
      initialFiles: files,
      accept: 'image/*',
      max,
      problem: chatFileProblem,
      upload,
      sendLabel: (count: number) => `Send ${count}`,
      onSend: () => undefined,
      onClose: () => undefined,
    })
  );
  return { out, upload };
}

describe('UploadTray', () => {
  it('counts a bad file as left out and keeps the good ones ready', () => {
    const { out } = tray([file('a.jpg'), file('IMG_1.HEIC', ''), file('b.jpg')]);
    expect(out).toContain('1 of 3');
    expect(out).toContain('File 2, IMG_1.HEIC, Cannot be used');
    expect(out).toContain('1 file cannot be used and will be left out.');
    expect(out).toContain('Send 2');
  });

  it('names what does not fit', () => {
    const many = Array.from({ length: 12 }, (_, index) => file(`p${index + 1}.jpg`));
    const { out } = tray(many);
    expect(out).toContain('Only 10 files fit here. Left out: p11.jpg, p12.jpg.');
    expect(out).toContain('Send 10');
    expect(tray([file('a.jpg')], 0).out).toContain('There is no room for more files.');
  });

  it('cannot send when nothing can be used', () => {
    const { out } = tray([file('film.mp4', 'video/mp4')]);
    expect(out).toContain('Only images and PDF files can be sent.');
    expect(out).toMatch(/<button type="submit"[^>]*disabled/);
  });
});

describe('what each place takes', () => {
  it('chat: pictures and PDFs up to 10 MB, with help for iPhone photos', () => {
    expect(CHAT_MAX_FILES).toBe(10);
    expect(chatFileProblem(file('a.pdf', 'application/pdf'))).toBeNull();
    expect(chatFileProblem(file('a.heic', ''))).toContain('Save the photo as JPG');
    expect(chatFileProblem(file('a.jpg', 'image/jpeg', CHAT_FILE_MAX_SIZE + 1))).toContain('10 MB');
  });

  it('documents: PDFs only, with a title from the file name', () => {
    expect(documentFileProblem(file('a.jpg'))).toContain('only PDF files');
    expect(titleFromFile('January plan.PDF')).toBe('January plan');
    expect(titleFromFile(`${'x'.repeat(200)}.pdf`)).toHaveLength(150);
  });

  it('portal: does not send a client to a place only the agency has', () => {
    const pdf = file('a.pdf', 'application/pdf');
    expect(portalMediaProblem(pdf, true)).toContain('in Chat');
    expect(portalMediaProblem(pdf, false)).toContain('by email');
    expect(portalMediaProblem(pdf, false)).not.toContain('calendar');
    expect(portalMediaProblem(file('a.jpg'), true)).toBeNull();
  });
});
