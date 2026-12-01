import { describe, expect, it } from 'vitest';
import { toLibraryExercise, type DatasetExercise } from './exercise-library-import';

const base: DatasetExercise = {
  id: 'X',
  name: 'X',
  equipment: 'dumbbell',
  category: 'strength',
  mechanic: 'compound',
  level: 'beginner',
  primaryMuscles: ['chest'],
  secondaryMuscles: [],
  instructions: ['Do it.'],
  images: ['X/0.jpg', 'X/1.jpg'],
};
const map = (over: Partial<DatasetExercise>) => toLibraryExercise({ ...base, ...over });

describe('toLibraryExercise', () => {
  it('maps equipment, keeping the dataset tag for gear that shares OTHER', () => {
    expect(map({ equipment: 'e-z curl bar' })).toMatchObject({ equipmentType: 'BARBELL' });
    expect(map({ equipment: 'body only' })).toMatchObject({ equipmentType: 'BODYWEIGHT', usesBodyweight: true });
    expect(map({ equipment: null })).toMatchObject({ equipmentType: 'BODYWEIGHT' });
    expect(map({ equipment: 'kettlebells' })).toMatchObject({ equipmentType: 'OTHER', equipment: 'kettlebells', usesBodyweight: false });
    expect(map({ equipment: 'machine', category: 'cardio' })).toMatchObject({ equipmentType: 'CARDIO', category: 'CARDIO', defaultRestSec: 60 });
  });

  it('maps muscles, category and rest', () => {
    expect(map({ mechanic: 'isolation', primaryMuscles: ['biceps'] })).toMatchObject({ category: 'ISOLATION', muscleGroup: 'BICEPS', defaultRestSec: 75 });
    expect(map({ mechanic: null, category: 'powerlifting', primaryMuscles: ['lats'] })).toMatchObject({ category: 'COMPOUND', muscleGroup: 'BACK_WIDTH', defaultRestSec: 180 });
    expect(map({ name: 'Side Lateral Raise', primaryMuscles: ['shoulders'] })?.muscleGroup).toBe('SHOULDERS_LATERAL');
    expect(map({ name: 'Reverse Flyes', primaryMuscles: ['shoulders'] })?.muscleGroup).toBe('SHOULDERS_REAR');
    expect(map({ name: 'Arnold Dumbbell Press', primaryMuscles: ['shoulders'] })?.muscleGroup).toBe('SHOULDERS_FRONT');
    expect(map({ primaryMuscles: ['neck'] })?.muscleGroup).toBe('OTHER');
    expect(map({ images: ['X/0.jpg'] })?.frames).toBe(1);
  });

  it('maps stretches to MOBILITY holds with a short rest', () => {
    expect(map({ category: 'stretching', equipment: 'body only', mechanic: null })).toMatchObject({
      category: 'MOBILITY',
      equipmentType: 'BODYWEIGHT',
      usesBodyweight: false,
      defaultRestSec: 15,
    });
    expect(map({ category: 'stretching', equipment: 'foam roll' })).toMatchObject({ category: 'MOBILITY', equipmentType: 'OTHER', equipment: 'foam roll' });
  });
});
