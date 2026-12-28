/** Files people often try that can never be a post, with what to do instead. */
export type UnsupportedFile = 'heic' | 'mov' | 'pdf';

export const UNSUPPORTED_FILE_HELP: Record<UnsupportedFile, string> = {
  heic: 'HEIC photos from an iPhone cannot be used here. Save the photo as JPG and upload that. For new photos, choose Settings, Camera, Formats, Most Compatible on the iPhone.',
  mov: 'MOV videos from an iPhone cannot be used here. Open the video in an editing app such as CapCut, export it as MP4 and upload that file.',
  pdf: 'A PDF cannot be a post. To let the client check it, add it under Documents in the calendar. To post its pages, save them as JPG pictures.',
};

const BY_EXTENSION: Record<string, UnsupportedFile> = {
  heic: 'heic',
  heif: 'heic',
  mov: 'mov',
  qt: 'mov',
  pdf: 'pdf',
};

const BY_TYPE: Record<string, UnsupportedFile> = {
  'image/heic': 'heic',
  'image/heif': 'heic',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
};

/** From the name and type the browser gives; HEIC often comes without a type. */
export function unsupportedByName(file: { name: string; type: string }): UnsupportedFile | null {
  if (BY_TYPE[file.type]) return BY_TYPE[file.type];
  // A usable type wins over an odd file name; the server looks at the content anyway.
  if (file.type) return null;
  return BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}

/** For a client who picks a PDF for their media library. The text above is for the team. */
export function portalPdfHelp(
  file: { name: string; type: string },
  chatOpen: boolean
): string | null {
  if (unsupportedByName(file) !== 'pdf') return null;
  return `Only photos and MP4 videos can go here. ${
    chatOpen ? 'Send PDFs in Chat.' : 'Send the PDF to your agency by email.'
  }`;
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** From the first bytes of the file, whatever it is called. */
export function unsupportedByContent(bytes: Uint8Array): UnsupportedFile | null {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (text(0, 5) === '%PDF-') return 'pdf';
  if (text(4, 8) !== 'ftyp') return null;
  const brand = text(8, 12);
  if (brand === 'qt  ') return 'mov';
  return HEIC_BRANDS.has(brand) ? 'heic' : null;
}
