import { describe, expect, it } from 'vitest';
import catalog from '@/data/exercise-media.json';
import guides from '@/data/exercise-guides.json';
import { getExerciseGuide } from './exercise-guide';

describe('exercise guides', () => {
  it('has steps and muscles for every exercise with pictures', () => {
    for (const group of catalog.groups) {
      const guide = (guides.guides as Record<string, { instructions: string[]; primaryMuscles: string[] }>)[group.datasetId];
      expect(guide?.instructions.length, group.datasetId).toBeGreaterThan(0);
      expect(guide?.primaryMuscles.length, group.datasetId).toBeGreaterThan(0);
    }
  });

  it('finds the guide by exercise name, with its pictures', () => {
    const guide = getExerciseGuide('Goblet squat');
    expect(guide).toMatchObject({ datasetId: 'Goblet_Squat', primaryMuscles: ['quadriceps'], approximate: false });
    expect(guide?.instructions[0]).toMatch(/kettlebell/);
    expect(guide?.frames[0]).toBe('/exercise-media/free-exercise-db/Goblet_Squat/0.jpg');
    expect(getExerciseGuide('Not an exercise')).toBeNull();
  });
});
