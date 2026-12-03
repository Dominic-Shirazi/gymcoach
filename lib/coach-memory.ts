import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import {
  COACH_MEMORY_MAX,
  type CoachMemoryCreate,
  type CoachMemoryUpdate,
} from '@/lib/schemas/coach-memory';

// What the voice coach remembers about the lifter (model CoachMemory). Every
// read and write is scoped to the owner; another user's id reads as not found.

const SELECT = { id: true, kind: true, text: true, createdAt: true, updatedAt: true } as const;

export function listCoachMemory(userId: string) {
  return db.coachMemory.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    select: SELECT,
  });
}

export async function addCoachMemory(userId: string, input: CoachMemoryCreate) {
  const count = await db.coachMemory.count({ where: { userId } });
  if (count >= COACH_MEMORY_MAX) {
    throw new ApiError(409, `The coach remembers ${COACH_MEMORY_MAX} things at most. Forget one first.`);
  }
  // The same line twice is one line.
  const same = await db.coachMemory.findFirst({
    where: { userId, text: { equals: input.text, mode: 'insensitive' } },
    select: SELECT,
  });
  if (same) return same;
  return db.coachMemory.create({ data: { userId, ...input }, select: SELECT });
}

export async function updateCoachMemory(userId: string, id: string, input: CoachMemoryUpdate) {
  const { count } = await db.coachMemory.updateMany({ where: { id, userId }, data: input });
  if (count === 0) throw new ApiError(404, 'Memory not found.');
  return db.coachMemory.findUniqueOrThrow({ where: { id }, select: SELECT });
}

export async function deleteCoachMemory(userId: string, id: string) {
  const { count } = await db.coachMemory.deleteMany({ where: { id, userId } });
  if (count === 0) throw new ApiError(404, 'Memory not found.');
}
