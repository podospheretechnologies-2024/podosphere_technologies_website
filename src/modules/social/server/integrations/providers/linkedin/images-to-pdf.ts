import 'server-only';
import sharp from 'sharp';
import type { PublishMedia } from '../../core/social-provider.interface';

/** Longest side of a picture in the PDF: sharp on a phone and a computer, and small in memory. */
const MAX_PIXELS_PER_SIDE = 2048;
/** Longest side of a page in points. */
const PAGE_SIDE = 1080;
const JPEG_QUALITY = 88;
// The size that LinkedIn allows for an image. A bigger one could use up the memory of the server.
export const INPUT_LIMITS = { limitInputPixels: 36_152_320, sequentialRead: true } as const;

/** One of the pictures cannot be used. The message is for people. */
export class ImagePageError extends Error {}

interface JpegPage {
  data: Buffer;
  width: number;
  height: number;
  channels: number;
}

async function toJpeg(image: Buffer, number: number): Promise<JpegPage> {
  try {
    const { data, info } = await sharp(image, INPUT_LIMITS)
      .rotate()
      .resize(MAX_PIXELS_PER_SIDE, MAX_PIXELS_PER_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, channels: info.channels };
  } catch {
    throw new ImagePageError(`Image ${number} of the document is damaged or too large`);
  }
}

/** Text in a PDF, as UTF-16 so that every script works. */
function pdfText(text: string): string {
  return `<FEFF${Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase()}>`;
}

/**
 * A PDF with one full-page JPEG per page. Written by hand because a PDF takes JPEG files as they
 * are: nothing has to be decoded again, and the PDF library cannot start inside the worker (see
 * reports/report-pdf.process.ts).
 */
export function writePdf(pages: readonly JpegPage[], title: string): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const write = (part: string | Buffer) => {
    const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part;
    parts.push(bytes);
    size += bytes.length;
  };
  /** Objects are numbered in the order they are written, from 1. */
  const object = (dictionary: string, stream?: Buffer) => {
    offsets.push(size);
    write(`${offsets.length} 0 obj\n${dictionary}\n`);
    if (stream) {
      write('stream\n');
      write(stream);
      write('\nendstream\n');
    }
    write('endobj\n');
  };

  // Catalog, page list and title are 1 to 3; every page then has three objects of its own.
  const pageObject = (index: number) => 4 + index * 3;
  // The bytes after the version tell programs that the file is binary.
  write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, index) => `${pageObject(index)} 0 R`).join(' ');
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  object(`<< /Title ${pdfText(title)} >>`);
  pages.forEach(({ data, width, height, channels }, index) => {
    const scale = PAGE_SIDE / Math.max(width, height);
    const box = `${(width * scale).toFixed(2)} ${(height * scale).toFixed(2)}`;
    const [page, content, image] = [0, 1, 2].map((step) => pageObject(index) + step);
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box}] /Contents ${content} 0 R ` +
        `/Resources << /XObject << /Im${page} ${image} 0 R >> >> >>`
    );
    const draw = Buffer.from(`q ${box.replace(' ', ' 0 0 ')} 0 0 cm /Im${page} Do Q`);
    object(`<< /Length ${draw.length} >>`, draw);
    object(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 ` +
        `/ColorSpace /${channels === 1 ? 'DeviceGray' : 'DeviceRGB'} /Filter /DCTDecode ` +
        `/Length ${data.length} >>`,
      data
    );
  });

  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  const start = size;
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${table}`);
  write(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 3 0 R >>\n`);
  write(`startxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts, size);
}

async function render(images: readonly Pick<PublishMedia, 'read'>[], title: string) {
  const pages: JpegPage[] = [];
  // One picture in memory at a time; what stays is its small JPEG.
  for (const [index, image] of images.entries()) {
    pages.push(await toJpeg(await image.read(), index + 1));
  }
  return writePdf(pages, title);
}

let lastRun: Promise<void> = Promise.resolve();

/** One image per page, each page in the shape of its image. Makes one document at a time. */
export function imagesToPdf(
  images: readonly Pick<PublishMedia, 'read'>[],
  title: string
): Promise<Buffer> {
  const run = lastRun.then(() => render(images, title));
  const done = () => {};
  lastRun = run.then(done, done);
  return run;
}
