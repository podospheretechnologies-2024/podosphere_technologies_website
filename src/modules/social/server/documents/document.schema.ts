import 'server-only';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { HttpError } from '@/shared/server/http-error';
import {
  DOCUMENT_KINDS,
  DOCUMENT_NOTE_MAX_LENGTH,
  DOCUMENT_TITLE_MAX_LENGTH,
} from '../../config/client-documents';

const titleSchema = z
  .string()
  .trim()
  .min(1, 'Give the document a title')
  .max(DOCUMENT_TITLE_MAX_LENGTH, `Keep the title under ${DOCUMENT_TITLE_MAX_LENGTH} characters`);
const kindSchema = z.enum(DOCUMENT_KINDS, 'Pick what kind of document it is');

const newDocumentSchema = z.object({ title: titleSchema, kind: kindSchema });
export type NewDocument = z.infer<typeof newDocumentSchema>;

export const updateDocumentSchema = z.object({
  title: titleSchema.optional(),
  kind: kindSchema.optional(),
});
export type UpdateDocumentBody = z.infer<typeof updateDocumentSchema>;

/** The version the user had on screen, so nobody sends another one than they looked at. */
export const sendDocumentSchema = z.object({ versionId: z.string().min(1).max(64) });

export const decideDocumentSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), versionId: z.string().min(1).max(64) }),
  z.object({
    action: z.literal('change'),
    versionId: z.string().min(1).max(64),
    note: z
      .string('Write what should change')
      .trim()
      .min(2, 'Write what should change')
      .max(DOCUMENT_NOTE_MAX_LENGTH, `Keep it under ${DOCUMENT_NOTE_MAX_LENGTH} characters`),
  }),
]);
export type DecideDocumentBody = z.infer<typeof decideDocumentSchema>;

/** The PDF is the request body, like every upload; its title and kind come in headers. */
export function readNewDocument(request: NextRequest): NewDocument {
  let title: string;
  try {
    title = decodeURIComponent(request.headers.get('x-document-title') ?? '');
  } catch {
    throw new HttpError(400, 'The title is not valid');
  }
  return newDocumentSchema.parse({ title, kind: request.headers.get('x-document-kind') });
}
