import type { NextRequest } from 'next/server';
import { csvImportCreateSchema } from '@/modules/social/server/posts/csv-import.schema';
import { csvImportService } from '@/modules/social/server/posts/csv-import.service';
import { permissionToSave } from '@/modules/social/server/posts/post-access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function POST(request: NextRequest) {
  try {
    const body = csvImportCreateSchema.parse(await request.json());
    const scope = await getClientScope(permissionToSave(body.mode));
    return Response.json(await csvImportService.create(scope, body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
