import type { EquipmentType, ExerciseCategory, MuscleGroup } from '@/lib/prisma-client';
import { isTimedCategory } from '@/lib/cardio-target';
import { db } from '@/lib/db';
import { constrainGymWeightAtOrBelow, type GymLoadConstraints } from '@/lib/gym-loads';

// A starting load for an exercise the lifter has never logged, when the
// coach's target would be 0. It comes from the exercise of the same muscle
// group on the same kind of equipment trained most recently: 80% of that
// exercise's best estimated 1RM over the last 120 days, brought to the row's
// reps and rounded down to a load the gym has. Never across equipment (a
// barbell press says little about one dumbbell) and never for bodyweight,
// timed or bodyweight-loaded rows. It is a suggestion to try, not a target:
// the live state keeps it apart from the target weight.

export const ESTIMATE_LOOKBACK_DAYS = 120;
// Unfamiliar movement, so below what the similar exercise suggests.
export const ESTIMATE_FACTOR = 0.8;

export interface EstimateSource {
  exerciseId: string;
  name: string;
  muscleGroup: MuscleGroup;
  equipmentType: EquipmentType;
  // Best weight x (1 + reps / 30) in the lookback, kg.
  e1rm: number;
  lastAt: Date;
}

export interface EstimateRow {
  exercise: {
    id: string;
    muscleGroup: MuscleGroup;
    equipmentType: EquipmentType;
    category: ExerciseCategory;
    usesBodyweight: boolean;
  };
  reps: number;
  loadConstraints?: GymLoadConstraints | null;
}

export interface WeightEstimate {
  weightKg: number;
  basis: { exerciseId: string; name: string };
}

export function canEstimate(row: EstimateRow): boolean {
  const ex = row.exercise;
  return !isTimedCategory(ex.category) && ex.equipmentType !== 'BODYWEIGHT' && !ex.usesBodyweight && row.reps > 0;
}

export function estimateFrom(row: EstimateRow, sources: EstimateSource[]): WeightEstimate | null {
  if (!canEstimate(row)) return null;
  const source = sources
    .filter(
      (s) =>
        s.exerciseId !== row.exercise.id &&
        s.muscleGroup === row.exercise.muscleGroup &&
        s.equipmentType === row.exercise.equipmentType &&
        s.e1rm > 0,
    )
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())[0];
  if (!source) return null;
  const raw = (source.e1rm * ESTIMATE_FACTOR) / (1 + row.reps / 30);
  const weightKg = constrainGymWeightAtOrBelow(raw, row.loadConstraints ?? null);
  if (!(weightKg > 0)) return null;
  return { weightKg, basis: { exerciseId: source.exerciseId, name: source.name } };
}

// The lifter's recent strength exercises with their best estimated 1RM.
export async function estimateSources(userId: string, now: Date): Promise<EstimateSource[]> {
  const since = new Date(now.getTime() - ESTIMATE_LOOKBACK_DAYS * 86_400_000);
  const rows = await db.$queryRaw<
    { exerciseId: string; name: string; muscleGroup: MuscleGroup; equipmentType: EquipmentType; e1rm: number; lastAt: Date }[]
  >`
    SELECT e.id AS "exerciseId", e.name, e."muscleGroup", e."equipmentType",
      MAX(s.weight * (1 + s.reps / 30.0::float8)) AS e1rm, MAX(s."completedAt") AS "lastAt"
    FROM "Set" s
    JOIN "Session" ss ON ss.id = s."sessionId"
    JOIN "Exercise" e ON e.id = s."exerciseId"
    WHERE ss."userId" = ${userId} AND s."isWarmup" = false AND s."isDropSet" = false
      AND s."durationSec" IS NULL AND s.weight > 0 AND s.reps BETWEEN 1 AND 20
      AND s."completedAt" >= ${since} AND s."completedAt" <= ${now}
    GROUP BY e.id, e.name, e."muscleGroup", e."equipmentType"`;
  return rows.map((r) => ({ ...r, e1rm: Number(r.e1rm), lastAt: new Date(r.lastAt) }));
}
