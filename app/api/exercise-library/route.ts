import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import {
  addLibraryExercise,
  getLibraryExercise,
  gymGear,
  LIBRARY_SEARCH_MAX,
  libraryFrames,
  libraryView,
  ownedLibraryIds,
  searchLibrary,
} from '@/lib/exercise-library';
import { exerciseCategoryValues, muscleGroupValues } from '@/lib/schemas/exercise';

// The exercise library page (app/(app)/exercises/library): search the
// free-exercise-db library and copy an exercise into the catalog on pick.

const searchSchema = z.object({
  query: z.string().trim().max(80).optional(),
  muscleGroup: z.enum(muscleGroupValues).optional(),
  category: z.enum(exerciseCategoryValues).optional(),
  // "1": only what the active gym's equipment allows.
  fitsGym: z.enum(['0', '1']).default('0'),
  limit: z.coerce.number().int().min(1).max(LIBRARY_SEARCH_MAX).default(LIBRARY_SEARCH_MAX),
});

const addSchema = z.object({ libraryId: z.string().trim().min(1).max(120) });

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const params = Object.fromEntries(
      [...new URL(req.url).searchParams].filter(([, value]) => value !== ''),
    );
    const parsed = searchSchema.safeParse(params);
    if (!parsed.success) throw new ApiError(400, 'Invalid search.');
    const { fitsGym, ...input } = parsed.data;
    let gear = null;
    if (fitsGym === '1') {
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { activeGymId: true },
      });
      gear = await gymGear(userId, user?.activeGymId ?? null);
    }
    const { total, exercises } = searchLibrary({ ...input, gear });
    const owned = await ownedLibraryIds(userId, exercises);
    return NextResponse.json({
      total,
      exercises: exercises.map((x) => ({
        ...libraryView(x),
        instructions: x.instructions,
        frames: libraryFrames(x),
        inCatalog: owned.get(x.id) ?? null,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const { libraryId } = await parseJsonBody(req, addSchema);
    if (!getLibraryExercise(libraryId)) throw new ApiError(404, 'Library exercise not found.');
    const added = await addLibraryExercise(userId, libraryId);
    return NextResponse.json(added, { status: added.created ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
