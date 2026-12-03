import type { WeightUnit } from '@/lib/prisma-client';
import { Prisma } from '@/prisma/generated/client';
import { isTimedCategory } from '@/lib/cardio-target';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { getLastPerformances, type LastPerformance } from '@/lib/last-performance';
import type { PRType } from '@/lib/records';
import { estimate1RM } from '@/lib/stats';
import { isDeloadActive } from '@/lib/deload';
import { getReturnToTrainingRecommendations } from '@/lib/return-to-training-history';
import { liveSessionGymInclude } from '@/lib/session-gym-selection';
import { blockIndexByRow, occurrenceCounts, rowBlockKey, setBlockKey } from '@/lib/exercise-blocks';
import { sessionPlanRows } from '@/lib/session-plan';
import { readinessForSuggestion } from '@/lib/progression';
import {
  gymLoadConstraintsFor,
  initialStrengthTarget,
  intraSetRecommendationFor,
  readinessSignalFromCheckin,
} from '@/lib/live-session-targets';
import { roundWeight, toDisplayWeight, unitLabel } from '@/lib/units';
import { canEstimate, estimateFrom, estimateSources, type WeightEstimate } from '@/lib/weight-estimate';

// Read model of a live session for a coach that cannot see the screen (the
// MCP live-session tools): what is done, which exercise is current, and the
// next set's targets, computed with the same helpers as the session runner
// (lib/live-session-targets.ts). The runner's readiness auto-regulation is a
// per-device preference; the server applies its default (on).

const sessionInclude = {
  workout: {
    include: {
      program: { select: { id: true, name: true } },
      exercises: { orderBy: { order: 'asc' as const }, include: { exercise: true } },
    },
  },
  exercises: { orderBy: { order: 'asc' as const }, include: { exercise: true } },
  sets: { orderBy: [{ completedAt: 'asc' as const }, { setNumber: 'asc' as const }] },
  gym: { include: liveSessionGymInclude },
};

export interface LiveSetView {
  setId: string;
  exerciseId: string;
  exerciseName: string;
  setNumber: number;
  weightKg: number;
  weight: number;
  reps: number;
  rir: number | null;
  durationSec: number | null;
  distanceM: number | null;
  isWarmup: boolean;
  isDropSet: boolean;
  notes: string | null;
  completedAt: string;
  // Records the set beat (weight, e1rm); empty for warm-ups and timed sets.
  prs: PRType[];
}

export interface NextSetTarget {
  programExerciseId: string;
  exerciseId: string;
  exerciseName: string;
  setNumber: number;
  // Strength: load in kg and in the trainee's unit, reps, RIR. targetRIR 0
  // means the set is taken to failure.
  weightKg: number | null;
  weight: number | null;
  reps: number | null;
  rir: number | null;
  toFailure: boolean;
  // Cardio targets from the workout row, when set.
  durationSec: number | null;
  distanceM: number | null;
  restSec: number;
  // Where a load comes from: "target" (the coach's own, from this session or
  // last time), "similar" (no target: an estimate from a similar exercise in
  // estimatedWeight, never the target itself) or null (no load: bodyweight,
  // timed, or nothing to go on).
  weightSource: WeightSource;
  estimatedWeightKg: number | null;
  estimatedWeight: number | null;
  // The exercise an estimate comes from, by name.
  weightBasis: string | null;
}

export type WeightSource = 'target' | 'similar' | null;

export async function getOwnedSessionState(userId: string, sessionId?: string) {
  const session = sessionId
    ? await db.session.findFirst({ where: { id: sessionId, userId }, include: sessionInclude })
    : await db.session.findFirst({
        where: { userId, finishedAt: null },
        orderBy: { startedAt: 'desc' },
        include: sessionInclude,
      });
  if (!session) {
    if (sessionId) throw new ApiError(404, 'Session not found.');
    return null;
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { unit: true, deloadUntil: true, bodyweight: true },
  });
  const unit: WeightUnit = user?.unit ?? 'KG';
  // Same rounding as the app shows (one decimal): a gym list stored in kg
  // (18.14 for a 40 lb dumbbell) reads back as 40, not 39.99.
  const display = (kg: number) => roundWeight(toDisplayWeight(kg, unit));

  const rows = sessionPlanRows(session);
  const rowBlocks = blockIndexByRow(rows);
  const counts = occurrenceCounts(rows);
  const blocks = rows.flatMap((pe) => {
    const block = rowBlocks.get(pe.id);
    return block == null
      ? []
      : [{ exerciseId: pe.exerciseId, block, occurrences: counts.get(pe.exerciseId) ?? 0 }];
  });
  const exerciseIds = rows.map((pe) => pe.exerciseId);

  const [lastPerformances, latestCheckin, returnRecommendations] = await Promise.all([
    getLastPerformances(userId, exerciseIds, session.id, blocks),
    db.readinessCheckin.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    getReturnToTrainingRecommendations({
      userId,
      programExercises: rows,
      excludeSessionId: session.id,
      now: session.startedAt,
      bodyweight: user?.bodyweight ?? null,
      gym: session.gym,
    }),
  ]);
  const now = new Date();
  const readiness = readinessForSuggestion(readinessSignalFromCheckin(latestCheckin), true);
  const deloadActive = isDeloadActive(user?.deloadUntil ?? null, now);

  const names = new Map(rows.map((pe) => [pe.exerciseId, pe.exercise.name]));
  const liveSets = session.sets.map((set) => ({
    ...set,
    createdAt: set.completedAt.getTime(),
  }));
  const keyOfSet = (set: { exerciseId: string; block?: number | null }) => setBlockKey(set, counts);
  const setsByKey = new Map<string, typeof liveSets>();
  for (const set of liveSets) {
    const key = keyOfSet(set);
    if (!setsByKey.has(key)) setsByKey.set(key, []);
    setsByKey.get(key)!.push(set);
  }
  for (const list of setsByKey.values()) list.sort((a, b) => a.setNumber - b.setNumber);
  const rowByKey = new Map(rows.map((pe) => [rowBlockKey(pe, rowBlocks), pe]));

  // Records each working set of this session beat (weight and estimated
  // 1RM, as lib/records.ts detectPRs): the best of earlier sessions from one
  // aggregate query, then this session's sets in the order they were done.
  const priorBests = exerciseIds.length
    ? await db.$queryRaw<{ exerciseId: string; maxWeight: number | null; maxE1rm: number | null }[]>`
        SELECT s."exerciseId", MAX(s.weight) AS "maxWeight", MAX(s.weight * (1 + s.reps / 30.0::float8)) AS "maxE1rm"
        FROM "Set" s JOIN "Session" ss ON ss.id = s."sessionId"
        WHERE ss."userId" = ${userId} AND s."sessionId" <> ${session.id}
          AND s."isWarmup" = false AND s."durationSec" IS NULL AND s."completedAt" <= ${now}
          AND s."exerciseId" IN (${Prisma.join([...new Set(exerciseIds)])})
        GROUP BY s."exerciseId"`
    : [];
  const bests = new Map(
    priorBests.map((row) => [row.exerciseId, { weight: row.maxWeight ?? 0, e1rm: row.maxE1rm ?? 0 }]),
  );
  const prsBySet = new Map<string, PRType[]>();
  for (const set of [...liveSets].sort((a, b) => a.createdAt - b.createdAt)) {
    if (set.isWarmup || set.durationSec != null) continue;
    const best = bests.get(set.exerciseId) ?? { weight: 0, e1rm: 0 };
    const e1rm = estimate1RM(set.weight, set.reps);
    const prs: PRType[] = [];
    if (set.weight > 0 && set.reps > 0) {
      if (set.weight > best.weight) prs.push('weight');
      if (e1rm > best.e1rm) prs.push('e1rm');
    }
    prsBySet.set(set.id, prs);
    bests.set(set.exerciseId, { weight: Math.max(best.weight, set.weight), e1rm: Math.max(best.e1rm, e1rm) });
  }

  const view = (set: (typeof liveSets)[number]): LiveSetView => ({
    setId: set.id,
    exerciseId: set.exerciseId,
    exerciseName: names.get(set.exerciseId) ?? 'Exercise',
    setNumber: set.setNumber,
    weightKg: set.weight,
    weight: display(set.weight),
    reps: set.reps,
    rir: set.rir,
    durationSec: set.durationSec,
    distanceM: set.distanceM,
    isWarmup: set.isWarmup,
    isDropSet: set.isDropSet,
    notes: set.notes,
    completedAt: set.completedAt.toISOString(),
    prs: prsBySet.get(set.id) ?? [],
  });

  const lastTimeView = (perf: LastPerformance | undefined) =>
    perf
      ? {
          sessionStartedAt: perf.sessionStartedAt.toISOString(),
          sets: perf.sets.map((set) => ({ weight: display(set.weight), reps: set.reps, rir: set.rir })),
        }
      : null;

  // The coach's target for the next set of a row: load in kg, reps and RIR.
  // Null for cardio and holds, which take their duration from the row.
  const strengthTarget = (pe: (typeof rows)[number]) => {
    if (isTimedCategory(pe.exercise.category)) return null;
    const key = rowBlockKey(pe, rowBlocks);
    const done = setsByKey.get(key) ?? [];
    const loadConstraints = gymLoadConstraintsFor(session.gym, pe);
    const recommendation = intraSetRecommendationFor({
      pe,
      rowKey: key,
      keyOfSet,
      completedSets: done,
      sessionSets: liveSets,
      programExerciseForKey: (k) => rowByKey.get(k),
      atMs: now.getTime(),
      readiness,
      deloadActive,
      maxWeight: returnRecommendations[pe.id]?.weightCeiling ?? null,
      loadConstraints,
    });
    return initialStrengthTarget({
      pe,
      existingSets: done,
      lastPerf: lastPerformances.get(key),
      readiness,
      deloadActive,
      recommendation,
      returnRecommendation: returnRecommendations[pe.id] ?? null,
      loadConstraints,
    });
  };

  const targets = rows.map((pe) => {
    const done = setsByKey.get(rowBlockKey(pe, rowBlocks)) ?? [];
    const complete = done.filter((set) => !set.isWarmup && !set.isDropSet).length >= pe.targetSets;
    return complete || session.finishedAt ? null : strengthTarget(pe);
  });
  // A row with no target load (never done): an estimate to try, from a
  // similar exercise (lib/weight-estimate.ts). Read only when one is needed.
  const estimateRow = (pe: (typeof rows)[number], reps: number) => ({
    exercise: pe.exercise,
    reps,
    loadConstraints: gymLoadConstraintsFor(session.gym, pe),
  });
  const needEstimate = rows.map((pe, i) => {
    const t = targets[i];
    return t != null && t.weight <= 0 && canEstimate(estimateRow(pe, t.reps));
  });
  const sources = needEstimate.some(Boolean) ? await estimateSources(userId, now) : [];
  const estimates: (WeightEstimate | null)[] = rows.map((pe, i) =>
    needEstimate[i] ? estimateFrom(estimateRow(pe, targets[i]!.reps), sources) : null,
  );
  const loadFields = (target: { weight: number } | null, estimate: WeightEstimate | null) => ({
    weightSource: (target && target.weight > 0 ? 'target' : estimate ? 'similar' : null) as WeightSource,
    estimatedWeightKg: estimate?.weightKg ?? null,
    estimatedWeight: estimate ? display(estimate.weightKg) : null,
    weightBasis: estimate?.basis.name ?? null,
  });

  const exercises = rows.map((pe, index) => {
    const key = rowBlockKey(pe, rowBlocks);
    const done = setsByKey.get(key) ?? [];
    const workingDone = done.filter((set) => !set.isWarmup && !set.isDropSet).length;
    const complete = workingDone >= pe.targetSets;
    const target = targets[index] ?? null;
    return {
      programExerciseId: pe.id,
      exerciseId: pe.exerciseId,
      name: pe.exercise.name,
      muscleGroup: pe.exercise.muscleGroup,
      category: pe.exercise.category,
      equipmentType: pe.exercise.equipmentType,
      supersetGroup: pe.supersetGroup,
      targetSets: pe.targetSets,
      targetRepsMin: pe.targetRepsMin,
      targetRepsMax: pe.targetRepsMax,
      targetRIR: pe.targetRIR,
      toFailure: pe.targetRIR === 0,
      restSec: pe.restSec,
      tempo: pe.tempo,
      // What a coach can say about form: the exercise's own notes (catalog
      // cues) and the program row's notes.
      formCue: pe.exercise.notes,
      rowNotes: pe.notes,
      workingSetsDone: workingDone,
      complete,
      // Position in the workout, comparable with skipped[].order.
      order: pe.order,
      // Hold or cardio length from the row; null for strength.
      targetDurationSec: isTimedCategory(pe.exercise.category) ? (pe.targetDurationSec ?? null) : null,
      // The coach's target for this row's next set while it is not complete
      // (the current row's equals nextSet); null when complete, timed or
      // the session is finished.
      target: target
        ? {
            weightKg: target.weight,
            weight: display(target.weight),
            reps: target.reps,
            rir: target.rir,
            ...loadFields(target, estimates[index] ?? null),
          }
        : null,
      // Where the next set of this row is logged: its number and, for an
      // exercise the workout repeats, its block (issue #429).
      nextSetNumber: (done.at(-1)?.setNumber ?? 0) + 1,
      block: rowBlocks.get(pe.id) ?? null,
      sets: done.map(view),
      // The previous session's working sets of this row, so a voice coach can
      // say "last time 40 for 10, 9, 8" and how long ago that was.
      lastTime: lastTimeView(lastPerformances.get(key)),
    };
  });

  const currentIndex = exercises.findIndex((exercise) => !exercise.complete);
  let nextSet: NextSetTarget | null = null;
  if (!session.finishedAt && currentIndex >= 0) {
    const pe = rows[currentIndex]!;
    const isCardio = isTimedCategory(pe.exercise.category);
    const strength = exercises[currentIndex]!.target;
    nextSet = {
      programExerciseId: pe.id,
      exerciseId: pe.exerciseId,
      exerciseName: pe.exercise.name,
      setNumber: exercises[currentIndex]!.nextSetNumber,
      weightKg: strength ? strength.weightKg : null,
      weight: strength ? strength.weight : null,
      reps: strength ? strength.reps : null,
      rir: strength ? strength.rir : null,
      toFailure: !isCardio && pe.targetRIR === 0,
      durationSec: isCardio ? (pe.targetDurationSec ?? null) : null,
      distanceM: isCardio ? (pe.targetDistanceM ?? null) : null,
      restSec: pe.restSec,
      ...(strength
        ? {
            weightSource: strength.weightSource,
            estimatedWeightKg: strength.estimatedWeightKg,
            estimatedWeight: strength.estimatedWeight,
            weightBasis: strength.weightBasis,
          }
        : { weightSource: null, estimatedWeightKg: null, estimatedWeight: null, weightBasis: null }),
    };
  }

  const lastSet = [...liveSets].sort((a, b) => b.createdAt - a.createdAt)[0];
  const restEndsAt =
    lastSet && !session.finishedAt
      ? new Date(
          lastSet.createdAt +
            (rows.find((pe) => rowBlockKey(pe, rowBlocks) === keyOfSet(lastSet))?.restSec ?? 0) *
              1000,
        )
      : null;

  return {
    session: {
      id: session.id,
      startedAt: session.startedAt.toISOString(),
      finishedAt: session.finishedAt?.toISOString() ?? null,
      freestyle: session.freestyle,
      workoutId: session.workoutId,
      workoutName: session.workout?.name ?? null,
      programName: session.workout?.program?.name ?? null,
      gymName: session.gym?.name ?? null,
      notes: session.notes,
    },
    unit: unitLabel(unit),
    deloadActive,
    currentExerciseIndex: currentIndex >= 0 ? currentIndex : null,
    nextSet,
    lastSet: lastSet ? view(lastSet) : null,
    rest: restEndsAt
      ? {
          endsAt: restEndsAt.toISOString(),
          remainingSec: Math.max(0, Math.round((restEndsAt.getTime() - now.getTime()) / 1000)),
        }
      : null,
    exercises,
    // Exercises skipped for this session (lib/session-plan.ts): off the plan
    // above, kept so a skip can be taken back.
    skipped: session.exercises
      .filter((row) => row.skippedAt != null)
      .map((row) => ({
        programExerciseId: row.id,
        exerciseId: row.exerciseId,
        name: row.exercise.name,
        category: row.exercise.category,
        order: row.order,
        targetSets: row.targetSets,
        targetRepsMin: row.targetRepsMin,
        targetRepsMax: row.targetRepsMax,
        targetDurationSec: row.targetDurationSec,
        skippedAt: row.skippedAt!.toISOString(),
      })),
  };
}

export type LiveSessionState = NonNullable<Awaited<ReturnType<typeof getOwnedSessionState>>>;
