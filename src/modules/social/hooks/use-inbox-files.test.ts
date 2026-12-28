import { expect, it } from 'vitest';
import { replyFileProblem } from './use-inbox-files';

const file = (name: string, type: string, size = 1000) => ({ name, type, size });

it.each([
  [file('a.jpg', 'image/jpeg'), null],
  [file('a.mp4', 'video/mp4'), null],
  [file('a.pdf', 'application/pdf'), null],
  [file('a.heic', ''), /HEIC/],
  [file('a.mov', 'video/quicktime'), /MOV/],
  [file('a.docx', 'application/msword'), /only photos, MP4 videos and PDF/],
  [file('a.mp4', 'video/mp4', 26 * 1024 * 1024), /larger than 25 MB/],
])('%j', (picked, problem) => {
  const answer = replyFileProblem(picked);
  if (problem) expect(answer).toMatch(problem);
  else expect(answer).toBeNull();
});
