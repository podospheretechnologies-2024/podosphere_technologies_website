import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MediaTray } from './media-tray';

const file = (name: string, type: string) => new File(['x'], name, { type });
const plan = file('plan.pdf', 'application/pdf');
const tray = (props: object) =>
  renderToStaticMarkup(
    createElement(MediaTray, {
      files: [plan, file('a.jpg', 'image/jpeg'), file('b.mp4', 'video/mp4')],
      max: 10,
      sendLabel: (count: number) => `Add ${count}`,
      onSend: () => undefined,
      onClose: () => undefined,
      ...props,
    })
  );

describe('MediaTray', () => {
  it('says what to do with a PDF, and takes it to the documents where that is possible', () => {
    const out = tray({ onPdfs: () => undefined });
    expect(out).toContain('A PDF cannot be a post.');
    expect(out).toContain('Add to Documents for approval');
    expect(out).toContain('Add 2');
    expect(tray({})).not.toContain('Add to Documents for approval');
    expect(tray({ files: [plan, plan], onPdfs: () => undefined })).toContain(
      'Add 2 PDFs to Documents for approval'
    );
  });

  it('takes only pictures where one picture is needed', () => {
    const out = tray({ onlyPictures: true });
    expect(out).toContain('Add 1');
    expect(out).toContain('b.mp4, Cannot be used');
  });
});
