import { describe, expect, it } from 'vitest';
import { estimateFrom, type EstimateRow, type EstimateSource } from '@/lib/weight-estimate';

const row = (over: Partial<EstimateRow['exercise']> = {}, reps = 10): EstimateRow => ({
  exercise: { id: 'new', muscleGroup: 'CHEST', equipmentType: 'DUMBBELL', category: 'COMPOUND', usesBodyweight: false, ...over },
  reps,
});
const source = (over: Partial<EstimateSource> = {}): EstimateSource => ({
  exerciseId: 'old',
  name: 'Flat dumbbell bench press',
  muscleGroup: 'CHEST',
  equipmentType: 'DUMBBELL',
  // 20 kg for 12: 20 x (1 + 12/30) = 28.
  e1rm: 28,
  lastAt: new Date('2026-12-01'),
  ...over,
});

describe('estimateFrom', () => {
  it('takes 80% of a similar exercise at the row reps, rounded down', () => {
    // 28 x 0.8 / (1 + 10/30) = 16.8 kg; no gym list, so one decimal.
    expect(estimateFrom(row(), [source()])).toEqual({ weightKg: 16.8, basis: { exerciseId: 'old', name: 'Flat dumbbell bench press' } });
  });

  it('uses the most recent exercise of the same muscle group and equipment', () => {
    const older = source({ exerciseId: 'a', name: 'Older press', lastAt: new Date('2026-10-01') });
    const barbell = source({ exerciseId: 'b', name: 'Barbell bench press', equipmentType: 'BARBELL', e1rm: 100, lastAt: new Date('2026-12-02') });
    const legs = source({ exerciseId: 'c', name: 'Goblet squat', muscleGroup: 'QUADS', lastAt: new Date('2026-12-02') });
    expect(estimateFrom(row(), [older, barbell, legs, source()])?.basis.name).toBe('Flat dumbbell bench press');
    expect(estimateFrom(row(), [barbell, legs])).toBeNull();
  });

  it('never estimates bodyweight, bodyweight-loaded or timed rows, or from itself', () => {
    expect(estimateFrom(row({ equipmentType: 'BODYWEIGHT' }), [source({ equipmentType: 'BODYWEIGHT' })])).toBeNull();
    expect(estimateFrom(row({ usesBodyweight: true }), [source()])).toBeNull();
    expect(estimateFrom(row({ category: 'MOBILITY' }), [source()])).toBeNull();
    expect(estimateFrom(row({ id: 'old' }), [source()])).toBeNull();
  });
});
