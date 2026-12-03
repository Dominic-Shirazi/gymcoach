import { NextResponse } from 'next/server';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { deleteCoachMemory, updateCoachMemory } from '@/lib/coach-memory';
import { coachMemoryUpdateSchema } from '@/lib/schemas/coach-memory';

interface Params {
  params: Promise<{ id: string }>;
}

// PATCH /api/coach-memory/[id]: corrects a remembered line.
export async function PATCH(req: Request, props: Params) {
  const params = await props.params;
  try {
    const userId = await requireApiUserId();
    const data = await parseJsonBody(req, coachMemoryUpdateSchema);
    return NextResponse.json(await updateCoachMemory(userId, params.id, data));
  } catch (err) {
    return handleApiError(err);
  }
}

// DELETE /api/coach-memory/[id]: the coach forgets it.
export async function DELETE(_req: Request, props: Params) {
  const params = await props.params;
  try {
    const userId = await requireApiUserId();
    await deleteCoachMemory(userId, params.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
