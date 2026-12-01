import { describe, expect, it } from 'vitest';
import library from '@/data/exercise-library.json';
import {
  findLibraryExerciseByName,
  getLibraryExercise,
  libraryFitsGym,
  libraryFrames,
  searchLibrary,
  type GymGear,
} from './exercise-library';
import { getExerciseGuide } from './exercise-guide';

// A home gym like the one in the issue: adjustable dumbbells, a bench saved
// as OTHER, stairs, floor space.
const home: GymGear = {
  types: new Set(['DUMBBELL', 'OTHER', 'CARDIO', 'BODYWEIGHT']),
  names: ['Adjustable dumbbells', 'Adjustable bench', 'Stairs', 'Open floor space'],
  capabilities: new Set(['BENCH_FLAT', 'BENCH_INCLINE']),
};
const lib = (id: string) => getLibraryExercise(id)!;

describe('exercise library', () => {
  it('ships the whole dataset, stretches as MOBILITY, pinned to a commit', () => {
    expect(library.exercises.length).toBeGreaterThan(850);
    expect(library.exercises.filter((x) => x.category === 'MOBILITY').length).toBeGreaterThan(100);
    expect(library.source.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('fits a gym by equipment type, and OTHER gear only when an item names it', () => {
    const swing = lib('One-Arm_Kettlebell_Swings');
    expect(swing.equipment).toBe('kettlebells');
    expect(libraryFitsGym(swing, home)).toBe(false);
    expect(libraryFitsGym(swing, { ...home, names: [...home.names, 'Kettlebells 12 and 16 kg'] })).toBe(true);
    expect(libraryFitsGym(swing, null)).toBe(true);
    expect(libraryFitsGym(lib('Barbell_Squat'), home)).toBe(false);
    expect(libraryFitsGym(lib('Goblet_Squat'), home)).toBe(false);
    expect(libraryFitsGym(lib('Dumbbell_Bench_Press'), home)).toBe(true);
    expect(libraryFitsGym(lib('Pushups'), home)).toBe(true);
  });

  it('searches by words and filters, beginner first', () => {
    const { exercises, total } = searchLibrary({ query: 'kettlebell', gear: null, limit: 5 });
    expect(total).toBeGreaterThan(5);
    expect(exercises).toHaveLength(5);
    expect(exercises.every((x) => /kettlebell/i.test(x.name))).toBe(true);
    expect(searchLibrary({ muscleGroup: 'CHEST', gear: home, limit: 50 }).exercises.every((x) => ['DUMBBELL', 'BODYWEIGHT'].includes(x.equipmentType))).toBe(true);
  });

  it('serves vendored frames as files and the rest through the library route', () => {
    expect(libraryFrames(lib('Dumbbell_Bench_Press'))[0]).toBe('/exercise-media/free-exercise-db/Dumbbell_Bench_Press/0.jpg');
    expect(libraryFrames(lib('One-Arm_Kettlebell_Swings'))).toEqual([
      '/exercise-media/library/One-Arm_Kettlebell_Swings/0.jpg',
      '/exercise-media/library/One-Arm_Kettlebell_Swings/1.jpg',
    ]);
  });

  it('gives an exercise added from the library its guide', () => {
    const name = lib('Alternating_Kettlebell_Press').name;
    expect(findLibraryExerciseByName(name.toUpperCase())?.id).toBe('Alternating_Kettlebell_Press');
    const guide = getExerciseGuide(name);
    expect(guide).toMatchObject({ datasetId: 'Alternating_Kettlebell_Press', approximate: false });
    expect(guide!.instructions.length).toBeGreaterThan(0);
    expect(guide!.frames[0]).toBe('/exercise-media/library/Alternating_Kettlebell_Press/0.jpg');
  });
});
