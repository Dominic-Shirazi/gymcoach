import { describe, expect, it } from 'vitest';
import { fitsGym, otherGear, type GymGear } from './equipment-fit';

const home: GymGear = {
  types: new Set(['DUMBBELL', 'OTHER', 'CARDIO', 'BODYWEIGHT']),
  names: ['Adjustable dumbbells', 'Adjustable bench', 'Stairs', 'Open floor space'],
};
const x = (name: string, equipmentType: GymGear['types'] extends Set<infer T> ? T : never, equipment?: string) => ({
  name,
  equipmentType,
  equipment,
});

describe('fitsGym', () => {
  it('allows everything when the gym lists no equipment, and bodyweight always', () => {
    expect(fitsGym(x('Barbell squat', 'BARBELL'), null)).toBe(true);
    expect(fitsGym(x('Push-up', 'BODYWEIGHT'), { types: new Set(['MACHINE']), names: ['Leg press'] })).toBe(true);
  });

  it('needs the equipment type for typed gear', () => {
    expect(fitsGym(x('Barbell squat', 'BARBELL'), home)).toBe(false);
    expect(fitsGym(x('Cable fly', 'CABLE'), home)).toBe(false);
    expect(fitsGym(x('Goblet squat', 'DUMBBELL'), home)).toBe(true);
  });

  it('needs an item that names OTHER gear, from the library tag or the exercise name', () => {
    expect(otherGear(x('Turkish get-up', 'OTHER', 'kettlebells'))).toBe('kettlebells');
    expect(otherGear(x('Kettlebell swing', 'OTHER'))).toBe('kettlebells');
    expect(otherGear(x('Banded face pull', 'OTHER'))).toBe('bands');
    expect(otherGear(x('Band pull-apart', 'OTHER'))).toBe('bands');
    expect(fitsGym(x('Kettlebell swing', 'OTHER'), home)).toBe(false);
    expect(fitsGym(x('Kettlebell swing', 'OTHER'), { ...home, names: [...home.names, 'Kettlebells 8-24 kg'] })).toBe(true);
    expect(fitsGym(x('Band pull-apart', 'OTHER'), { ...home, names: [...home.names, 'Resistance bands'] })).toBe(true);
  });

  it('matches gear it cannot name by a word of the item name', () => {
    expect(fitsGym(x('Sled push', 'OTHER', 'other'), home)).toBe(false);
    expect(fitsGym(x('Sled push', 'OTHER', 'other'), { ...home, names: [...home.names, 'Prowler sled'] })).toBe(true);
  });
});
