import { NextResponse } from 'next/server';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { addCoachMemory, listCoachMemory } from '@/lib/coach-memory';
import { coachMemoryCreateSchema } from '@/lib/schemas/coach-memory';

// GET /api/coach-memory: what the voice coach remembers, oldest first.
export async function GET() {
  try {
    const userId = await requireApiUserId();
    return NextResponse.json({ memories: await listCoachMemory(userId) });
  } catch (err) {
    return handleApiError(err);
  }
}

// POST /api/coach-memory: adds a line (lib/coach-memory.ts).
export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const data = await parseJsonBody(req, coachMemoryCreateSchema);
    return NextResponse.json(await addCoachMemory(userId, data), { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
