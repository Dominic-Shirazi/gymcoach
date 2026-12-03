import { describe, expect, it } from 'vitest';
import {
  busyGearBlocks,
  muscleMatch,
  musclesOf,
  needsBench,
  rankAlternatives,
  whyLine,
  type AlternativeCandidate,
} from '@/lib/exercise-alternatives';

const bench = { primary: ['chest'], secondary: ['shoulders', 'triceps'] };

function candidate(over: Partial<AlternativeCandidate> & { name: string }): AlternativeCandidate {
  return {
    exerciseId: null,
    libraryId: null,
    muscleGroup: 'CHEST',
    category: 'COMPOUND',
    equipmentType: 'DUMBBELL',
    usesBodyweight: false,
    isFavorite: false,
    level: 'beginner',
    muscles: bench,
    lastDoneAt: null,
    ...over,
  };
}

const options = { onList: new Set<string>(), busy: new Set<never>(), gear: null, unavailable: new Set<string>(), limit: 6 };
const target = { exerciseId: 'bench', name: 'Barbell Bench Press', category: 'COMPOUND' as const, muscles: bench };

describe('muscleMatch', () => {
  it('counts a floor press (triceps first, chest second) as doing the same job', () => {
    const floor = muscleMatch(bench, { primary: ['triceps'], secondary: ['chest', 'shoulders'] });
    expect(floor).toMatchObject({ primary: 0, cross: 2, secondary: 1 });
  });

  it('refuses an exercise that only shares a secondary muscle', () => {
    expect(muscleMatch(bench, { primary: ['quadriceps'], secondary: ['triceps'] })).toBeNull();
  });
});

describe('needsBench and busy gear', () => {
  it('reads a bench from the name, and none for a floor press or a machine', () => {
    expect(needsBench({ name: 'Dumbbell Bench Press', equipmentType: 'DUMBBELL' })).toBe(true);
    expect(needsBench({ name: 'Dumbbell Flyes', equipmentType: 'DUMBBELL' })).toBe(true);
    expect(needsBench({ name: 'Bulgarian split squat', equipmentType: 'DUMBBELL' })).toBe(true);
    expect(needsBench({ name: 'Dumbbell Floor Press', equipmentType: 'DUMBBELL' })).toBe(false);
    expect(needsBench({ name: 'Seated Cable Rows', equipmentType: 'CABLE' })).toBe(false);
  });

  it('reads a bench from the library steps when the name does not say it', () => {
    expect(needsBench({ name: 'Close-Grip Dumbbell Press', equipmentType: 'DUMBBELL' })).toBe(true);
    expect(needsBench({ name: 'Pushups', equipmentType: 'BODYWEIGHT' })).toBe(false);
    expect(needsBench({ name: 'Mine', equipmentType: 'DUMBBELL', instructions: ['Lie back on a flat bench.'] })).toBe(true);
  });

  it('blocks the equipment named as taken', () => {
    const busy = new Set(['barbell', 'bench'] as const);
    expect(busyGearBlocks({ name: 'Floor Press', equipmentType: 'BARBELL' }, busy)).toBe(true);
    expect(busyGearBlocks({ name: 'Pushups', equipmentType: 'BODYWEIGHT' }, busy)).toBe(false);
  });
});

describe('rankAlternatives', () => {
  it('ranks by muscles, then the lifter history, and leaves out today and busy gear', () => {
    const ranked = rankAlternatives(
      target,
      [
        candidate({ name: 'Pec Deck', equipmentType: 'MACHINE', category: 'ISOLATION', muscles: { primary: ['chest'], secondary: [] } }),
        candidate({ name: 'Dumbbell Bench Press', libraryId: 'Dumbbell_Bench_Press' }),
        candidate({ name: 'Pushups', equipmentType: 'BODYWEIGHT' }),
        candidate({ name: 'Dumbbell Floor Press', exerciseId: 'floor', lastDoneAt: new Date('2026-11-01'), muscles: { primary: ['triceps'], secondary: ['chest', 'shoulders'] } }),
        candidate({ name: 'Incline Press', exerciseId: 'incline' }),
        candidate({ name: 'Squat', muscleGroup: 'QUADS', muscles: { primary: ['quadriceps'], secondary: [] } }),
        candidate({ name: 'Plank', category: 'MOBILITY' }),
      ],
      { ...options, onList: new Set(['incline']), busy: new Set(['bench'] as const) },
    );
    expect(ranked.map((r) => r.candidate.name)).toEqual(['Dumbbell Floor Press', 'Pushups', 'Pec Deck']);
  });

  it('breaks a tie with the same equipment as the exercise replaced', () => {
    const ranked = rankAlternatives(
      { ...target, equipmentType: 'DUMBBELL' },
      [
        candidate({ name: 'Pushups', equipmentType: 'BODYWEIGHT' }),
        candidate({ name: 'Dumbbell Floor Press', muscles: { primary: ['triceps'], secondary: ['chest', 'shoulders'] } }),
      ],
      options,
    );
    expect(ranked.map((r) => r.candidate.name)).toEqual(['Dumbbell Floor Press', 'Pushups']);
  });

  it('leaves out the exercise itself, also under another id', () => {
    const ranked = rankAlternatives(target, [candidate({ name: 'barbell bench press', libraryId: 'x' })], options);
    expect(ranked).toEqual([]);
  });
});

describe('whyLine and musclesOf', () => {
  it('says what the swap keeps', () => {
    const floor = candidate({ name: 'Dumbbell Floor Press', lastDoneAt: new Date(), muscles: { primary: ['triceps'], secondary: ['chest'] } });
    const match = muscleMatch(bench, floor.muscles)!;
    expect(whyLine(bench, floor, match, new Set(['bench']))).toBe('works the chest, dumbbells, no bench, done before');
    const same = candidate({ name: 'Dumbbell Bench Press' });
    expect(whyLine(bench, same, muscleMatch(bench, bench)!, new Set())).toBe('same muscles, dumbbells');
  });

  it('reads the library muscles by name, else the muscle group', () => {
    expect(musclesOf({ name: 'Dumbbell Bench Press', muscleGroup: 'CHEST' })).toEqual(bench);
    expect(musclesOf({ name: 'My own press', muscleGroup: 'QUADS' })).toEqual({ primary: ['quadriceps'], secondary: [] });
  });
});
