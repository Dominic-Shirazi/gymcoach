import { Prisma } from '@/prisma/generated/client';
import type { EquipmentType, ExerciseCategory, MuscleGroup, WeightUnit } from '@/lib/prisma-client';
import { isTimedCategory } from '@/lib/cardio-target';
import { db } from '@/lib/db';
import { exerciseNeeds, fitsGym, gymGear, type GymGear } from '@/lib/equipment-fit';
import {
  findLibraryExerciseByName,
  getLibraryExercise,
  libraryExercises,
  ownedLibraryIds,
} from '@/lib/exercise-library';
import type { LibraryExercise } from '@/lib/exercise-library-import';
import { getExerciseMedia } from '@/lib/exercise-media';
import { gymLoadConstraintsFor, type LiveSessionGym } from '@/lib/live-session-targets';
import { liveSessionGymInclude } from '@/lib/session-gym-selection';
import { roundWeight, toDisplayWeight } from '@/lib/units';
import { estimateFrom, estimateSources, type EstimateSource } from '@/lib/weight-estimate';

// Exercises that can replace one in today's session when its equipment is
// taken ("there isn't a bench free"): the lifter's own exercises and the
// free-exercise-db library, ranked by how much the muscles overlap (the
// library's primary and secondary muscles), then by the lifter's history.
// Unlike find_substitutes it crosses muscle groups (a floor press works the
// chest of a bench press as a secondary muscle), drops equipment the lifter
// says is not free, and gives each one a load to try.

export const ALTERNATIVES_MAX = 10;

export const BUSY_GEAR = ['bench', 'barbell', 'dumbbell', 'cable', 'machine'] as const;
export type BusyGear = (typeof BUSY_GEAR)[number];

// The library's muscle names for an exercise we cannot match by name.
const GROUP_MUSCLES: Record<MuscleGroup, string[]> = {
  CHEST: ['chest'],
  BACK_WIDTH: ['lats'],
  BACK_THICKNESS: ['middle back'],
  SHOULDERS_FRONT: ['shoulders'],
  SHOULDERS_LATERAL: ['shoulders'],
  SHOULDERS_REAR: ['shoulders'],
  BICEPS: ['biceps'],
  TRICEPS: ['triceps'],
  FOREARMS: ['forearms'],
  QUADS: ['quadriceps'],
  HAMSTRINGS: ['hamstrings'],
  GLUTES: ['glutes'],
  CALVES: ['calves'],
  ABS: ['abdominals'],
  LOWER_BACK: ['lower back'],
  OTHER: [],
};

export interface Muscles {
  primary: string[];
  secondary: string[];
}

function libraryMatch(name: string): LibraryExercise | null {
  const media = getExerciseMedia(name);
  return findLibraryExerciseByName(name) ?? (media ? getLibraryExercise(media.datasetId) : null);
}

export function musclesOf(x: { name: string; muscleGroup: MuscleGroup }): Muscles {
  const lib = libraryMatch(x.name);
  if (lib && lib.primaryMuscles.length > 0) {
    return { primary: lib.primaryMuscles, secondary: lib.secondaryMuscles };
  }
  return { primary: GROUP_MUSCLES[x.muscleGroup], secondary: [] };
}

// A bench the exercise cannot do without: one its name asks for (an incline,
// "bench"), one it is done lying or sitting on with free weights, or one the
// library's instructions put the lifter on ("Lie down on a flat bench").
export function needsBench(x: { name: string; equipmentType: EquipmentType; instructions?: string[] }): boolean {
  if (exerciseNeeds(x).some((need) => need.startsWith('BENCH_'))) return true;
  if (x.equipmentType === 'MACHINE' || x.equipmentType === 'CABLE' || x.equipmentType === 'CARDIO') return false;
  const name = x.name.toLowerCase();
  if (/\bfloor\b/.test(name)) return false;
  const steps = x.instructions ?? libraryMatch(x.name)?.instructions ?? [];
  if (steps.some((step) => /\b(flat|incline|decline|on an?|on the|onto an?|a) bench\b/i.test(step))) return true;
  return /\b(bench|lying|seated|fl(y|ye|ys|yes|ies)|skull ?crushers?|preacher|chest[- ]supported|pullovers?|hip thrusts?|bulgarian|step[- ]?ups?)\b/.test(name);
}

export function busyGearBlocks(x: { name: string; equipmentType: EquipmentType; instructions?: string[] }, busy: Set<BusyGear>): boolean {
  if (busy.has('bench') && needsBench(x)) return true;
  const type: Partial<Record<EquipmentType, BusyGear>> = {
    BARBELL: 'barbell',
    DUMBBELL: 'dumbbell',
    CABLE: 'cable',
    MACHINE: 'machine',
  };
  const gear = type[x.equipmentType];
  return gear != null && busy.has(gear);
}

export interface AlternativeCandidate {
  exerciseId: string | null;
  libraryId: string | null;
  name: string;
  muscleGroup: MuscleGroup;
  category: ExerciseCategory;
  equipmentType: EquipmentType;
  usesBodyweight: boolean;
  isFavorite: boolean;
  level: string | null;
  muscles: Muscles;
  lastDoneAt: Date | null;
  // The library's steps, when known; read for a bench.
  instructions?: string[];
}

export interface MuscleMatch {
  // Primary muscles both share; primary of one that is secondary in the
  // other (both ways); secondary muscles both share.
  primary: number;
  cross: number;
  secondary: number;
  score: number;
}

export function muscleMatch(target: Muscles, c: Muscles): MuscleMatch | null {
  const has = (list: string[], m: string) => list.includes(m);
  const primary = target.primary.filter((m) => has(c.primary, m)).length;
  const tpInCs = target.primary.filter((m) => has(c.secondary, m)).length;
  const cpInTs = c.primary.filter((m) => has(target.secondary, m)).length;
  const secondary = target.secondary.filter((m) => has(c.secondary, m)).length;
  // Something of the same job: a shared primary muscle, or the two muscles
  // trading places (bench press: chest, then triceps; floor press: triceps,
  // then chest).
  if (primary === 0 && !(tpInCs > 0 && cpInTs > 0)) return null;
  const cross = tpInCs + cpInTs;
  return { primary, cross, secondary, score: 3 * primary + 2 * cross + secondary };
}

export interface RankedAlternative {
  candidate: AlternativeCandidate;
  match: MuscleMatch;
}

const LEVELS: Record<string, number> = { beginner: 0, intermediate: 1, expert: 2 };

// Pure ranking, so the rules are tested without a database: the muscle score
// (plus one for the same category, compound for compound), then the lifter's
// own exercises done before (most recent first), favourites, the same
// equipment as the exercise replaced (dumbbells for dumbbells), easier
// library ones, and the name.
export function rankAlternatives(
  target: { exerciseId: string; name: string; category: ExerciseCategory; equipmentType?: EquipmentType; muscles: Muscles },
  candidates: AlternativeCandidate[],
  options: { onList: Set<string>; busy: Set<BusyGear>; gear: GymGear | null; unavailable: Set<string>; limit: number },
): RankedAlternative[] {
  const timed = isTimedCategory(target.category);
  const seen = new Set<string>();
  const ranked: (RankedAlternative & { sort: number })[] = [];
  for (const c of candidates) {
    const key = c.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    if (c.exerciseId && (c.exerciseId === target.exerciseId || options.onList.has(c.exerciseId))) continue;
    if (c.exerciseId && options.unavailable.has(c.exerciseId)) continue;
    if (key === target.name.trim().toLowerCase()) continue;
    if (isTimedCategory(c.category) !== timed) continue;
    if (busyGearBlocks(c, options.busy)) continue;
    const libraryEquipment = c.libraryId ? getLibraryExercise(c.libraryId)?.equipment : libraryMatch(c.name)?.equipment;
    if (!fitsGym({ ...c, equipment: libraryEquipment }, options.gear)) continue;
    const match = muscleMatch(target.muscles, c.muscles);
    if (!match) continue;
    seen.add(key);
    ranked.push({ candidate: c, match, sort: match.score + Number(c.category === target.category) });
  }
  const done = (c: AlternativeCandidate) => c.lastDoneAt?.getTime() ?? 0;
  return ranked
    .sort(
      (a, b) =>
        b.sort - a.sort ||
        done(b.candidate) - done(a.candidate) ||
        Number(b.candidate.isFavorite) - Number(a.candidate.isFavorite) ||
        Number(b.candidate.equipmentType === target.equipmentType) - Number(a.candidate.equipmentType === target.equipmentType) ||
        Number(b.candidate.exerciseId != null) - Number(a.candidate.exerciseId != null) ||
        (LEVELS[a.candidate.level ?? ''] ?? 1) - (LEVELS[b.candidate.level ?? ''] ?? 1) ||
        a.candidate.name.localeCompare(b.candidate.name),
    )
    .slice(0, options.limit)
    .map(({ candidate, match }) => ({ candidate, match }));
}

const GEAR_WORDS: Partial<Record<EquipmentType, string>> = {
  DUMBBELL: 'dumbbells',
  BARBELL: 'a barbell',
  CABLE: 'a cable',
  MACHINE: 'a machine',
  BODYWEIGHT: 'bodyweight',
};

// A short reason for the list: "same muscles, dumbbells, done before".
export function whyLine(target: Muscles, c: AlternativeCandidate, match: MuscleMatch, busy: Set<BusyGear>): string {
  const same =
    c.muscles.primary.length === target.primary.length &&
    target.primary.every((m) => c.muscles.primary.includes(m));
  const shared = target.primary.filter((m) => c.muscles.primary.includes(m) || c.muscles.secondary.includes(m));
  const parts = [same && match.primary > 0 ? 'same muscles' : `works the ${shared.join(' and ')}`];
  const gear = GEAR_WORDS[c.equipmentType];
  if (gear) parts.push(gear);
  if (busy.has('bench') && !needsBench(c)) parts.push('no bench');
  if (c.lastDoneAt) parts.push('done before');
  return parts.join(', ');
}

export interface Alternative {
  // Null for a library exercise not in the lifter's catalog yet: pass
  // libraryId to add_library_exercise first.
  exerciseId: string | null;
  libraryId: string | null;
  name: string;
  category: ExerciseCategory;
  equipmentType: EquipmentType;
  muscleGroup: MuscleGroup;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  lastDoneAt: string | null;
  // A load to try: "history" (the top weight of the last time it was done),
  // "similar" (an estimate from a similar exercise, lib/weight-estimate.ts)
  // or null (bodyweight, timed, or nothing to go on).
  weightSource: 'history' | 'similar' | null;
  estimatedWeightKg: number | null;
  estimatedWeight: number | null;
  weightBasis: string | null;
  why: string;
}

// The top working weight of the last day each exercise was done, kg.
async function lastTopWeights(userId: string, exerciseIds: string[]): Promise<Map<string, number>> {
  if (exerciseIds.length === 0) return new Map();
  const rows = await db.$queryRaw<{ exerciseId: string; weight: number }[]>`
    SELECT DISTINCT ON (s."exerciseId") s."exerciseId", s.weight
    FROM "Set" s JOIN "Session" ss ON ss.id = s."sessionId"
    WHERE ss."userId" = ${userId} AND s."isWarmup" = false AND s."isDropSet" = false
      AND s."durationSec" IS NULL AND s.weight > 0
      AND s."exerciseId" IN (${Prisma.join(exerciseIds)})
    ORDER BY s."exerciseId", date_trunc('day', s."completedAt") DESC, s.weight DESC`;
  return new Map(rows.map((r) => [r.exerciseId, Number(r.weight)]));
}

export async function findAlternatives(
  userId: string,
  input: {
    sessionId: string;
    exerciseId: string;
    reps: number;
    onList: string[];
    without?: BusyGear[];
    limit?: number;
    unit: WeightUnit;
    now?: Date;
  },
): Promise<{ target: { exerciseId: string; name: string } & Muscles; alternatives: Alternative[] }> {
  const now = input.now ?? new Date();
  const [target, session] = await Promise.all([
    db.exercise.findFirst({ where: { id: input.exerciseId, userId } }),
    db.session.findFirst({
      where: { id: input.sessionId, userId },
      select: { gymId: true, gym: { include: liveSessionGymInclude } },
    }),
  ]);
  if (!target) throw new Error('Exercise not found.');
  const muscles = musclesOf(target);
  const gymId = session?.gymId ?? null;

  const [owned, gear, configs] = await Promise.all([
    db.exercise.findMany({ where: { userId } }),
    gymGear(userId, gymId),
    gymId
      ? db.gymExerciseConfig.findMany({ where: { gymId, gym: { userId }, isAvailable: false }, select: { exerciseId: true } })
      : Promise.resolve([]),
  ]);
  const lastDone = await db.set.groupBy({
    by: ['exerciseId'],
    where: { exerciseId: { in: owned.map((e) => e.id) }, session: { userId } },
    _max: { completedAt: true },
  });
  const doneAt = new Map(lastDone.flatMap((r) => (r._max.completedAt ? [[r.exerciseId, r._max.completedAt] as const] : [])));

  const library = libraryExercises();
  const inCatalog = await ownedLibraryIds(userId, [...library]);
  const candidates: AlternativeCandidate[] = [
    ...owned.map((e) => ({
      exerciseId: e.id,
      libraryId: null,
      name: e.name,
      muscleGroup: e.muscleGroup,
      category: e.category,
      equipmentType: e.equipmentType,
      usesBodyweight: e.usesBodyweight,
      isFavorite: e.isFavorite,
      level: null,
      muscles: musclesOf(e),
      lastDoneAt: doneAt.get(e.id) ?? null,
    })),
    ...library
      .filter((x) => !inCatalog.has(x.id))
      .map((x) => ({
        exerciseId: null,
        libraryId: x.id,
        name: x.name,
        muscleGroup: x.muscleGroup,
        category: x.category,
        equipmentType: x.equipmentType,
        usesBodyweight: x.usesBodyweight,
        isFavorite: false,
        level: x.level,
        muscles: { primary: x.primaryMuscles, secondary: x.secondaryMuscles },
        lastDoneAt: null,
        instructions: x.instructions,
      })),
  ];
  const busy = new Set(input.without ?? []);
  const ranked = rankAlternatives({ exerciseId: target.id, name: target.name, category: target.category, equipmentType: target.equipmentType, muscles }, candidates, {
    onList: new Set(input.onList),
    busy,
    gear,
    unavailable: new Set(configs.map((c) => c.exerciseId)),
    limit: Math.min(input.limit ?? 6, ALTERNATIVES_MAX),
  });

  const ids = ranked.flatMap((r) => (r.candidate.exerciseId ? [r.candidate.exerciseId] : []));
  const [tops, sources] = await Promise.all([
    lastTopWeights(userId, ids),
    ranked.length ? estimateSources(userId, now) : Promise.resolve([] as EstimateSource[]),
  ]);
  const display = (kg: number) => roundWeight(toDisplayWeight(kg, input.unit));
  const gym = (session?.gym ?? null) as LiveSessionGym | null;

  return {
    target: { exerciseId: target.id, name: target.name, ...muscles },
    alternatives: ranked.map(({ candidate: c, match }) => {
      const loaded = !isTimedCategory(c.category) && c.equipmentType !== 'BODYWEIGHT' && !c.usesBodyweight;
      const top = loaded && c.exerciseId ? tops.get(c.exerciseId) : undefined;
      const estimate =
        loaded && top == null
          ? estimateFrom(
              {
                exercise: { id: c.exerciseId ?? `library:${c.libraryId}`, muscleGroup: c.muscleGroup, equipmentType: c.equipmentType, category: c.category, usesBodyweight: c.usesBodyweight },
                reps: input.reps,
                loadConstraints: gymLoadConstraintsFor(gym, { exerciseId: c.exerciseId ?? '', exercise: { equipmentType: c.equipmentType } }),
              },
              sources,
            )
          : null;
      const kg = top ?? estimate?.weightKg ?? null;
      return {
        exerciseId: c.exerciseId,
        libraryId: c.libraryId,
        name: c.name,
        category: c.category,
        equipmentType: c.equipmentType,
        muscleGroup: c.muscleGroup,
        primaryMuscles: c.muscles.primary,
        secondaryMuscles: c.muscles.secondary,
        lastDoneAt: c.lastDoneAt?.toISOString() ?? null,
        weightSource: top != null ? 'history' : estimate ? 'similar' : null,
        estimatedWeightKg: kg,
        estimatedWeight: kg != null ? display(kg) : null,
        weightBasis: top != null ? c.name : (estimate?.basis.name ?? null),
        why: whyLine(muscles, c, match, busy),
      };
    }),
  };
}
