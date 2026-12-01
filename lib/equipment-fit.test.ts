import { describe, expect, it } from 'vitest';
import { exerciseNeeds, fitsGym, itemCapabilities, otherGear, type GymGear } from './equipment-fit';

const home: GymGear = {
  types: new Set(['DUMBBELL', 'OTHER', 'CARDIO', 'BODYWEIGHT']),
  names: ['Adjustable dumbbells', 'Adjustable bench', 'Stairs', 'Open floor space'],
  capabilities: new Set(['BENCH_FLAT', 'BENCH_INCLINE']),
};
const x = (name: string, equipmentType: GymGear['types'] extends Set<infer T> ? T : never, equipment?: string) => ({
  name,
  equipmentType,
  equipment,
});

describe('fitsGym', () => {
  it('allows everything when the gym lists no equipment, and bodyweight always', () => {
    expect(fitsGym(x('Barbell squat', 'BARBELL'), null)).toBe(true);
    expect(fitsGym(x('Push-up', 'BODYWEIGHT'), { types: new Set(['MACHINE']), names: ['Leg press'], capabilities: new Set() })).toBe(true);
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

describe('bench angles and pull-up bars', () => {
  it('reads what an exercise needs from its name', () => {
    expect(exerciseNeeds(x('Decline dumbbell bench press', 'DUMBBELL'))).toEqual(['BENCH_DECLINE']);
    expect(exerciseNeeds(x('Incline dumbbell curl (bench 60 deg)', 'DUMBBELL'))).toEqual(['BENCH_INCLINE']);
    expect(exerciseNeeds(x('Flat dumbbell bench press', 'DUMBBELL'))).toEqual(['BENCH_FLAT']);
    expect(exerciseNeeds(x('Barbell bench press', 'BARBELL'))).toEqual(['BENCH_FLAT']);
    expect(exerciseNeeds(x('Decline push-up', 'BODYWEIGHT'))).toEqual([]);
    expect(exerciseNeeds(x('Incline Push-Up', 'BODYWEIGHT'))).toEqual([]);
    expect(exerciseNeeds(x('Pronated pull-ups (weighted if possible)', 'BODYWEIGHT'))).toEqual(['PULL_UP_BAR']);
    expect(exerciseNeeds(x('Hanging leg raises', 'BODYWEIGHT'))).toEqual(['PULL_UP_BAR']);
    expect(exerciseNeeds(x('Lat pulldown (wide grip)', 'CABLE'))).toEqual([]);
    expect(exerciseNeeds(x('Pullover', 'DUMBBELL'))).toEqual([]);
    expect(exerciseNeeds(x('Decline crunch machine', 'MACHINE'))).toEqual([]);
  });

  it('reads an item from its saved capabilities, else its name and description', () => {
    expect(itemCapabilities({ name: 'Bench', capabilities: ['BENCH_FLAT'] })).toEqual(['BENCH_FLAT']);
    expect(itemCapabilities({ name: 'Flat bench' })).toEqual(['BENCH_FLAT']);
    expect(itemCapabilities({ name: 'Adjustable bench' }).sort()).toEqual(['BENCH_FLAT', 'BENCH_INCLINE']);
    expect(
      itemCapabilities({
        name: 'Adjustable bench',
        description: 'Adjustable weight bench. Positions: 90 degree upright, incline, flat, steep decline.',
      }).sort(),
    ).toEqual(['BENCH_DECLINE', 'BENCH_FLAT', 'BENCH_INCLINE']);
    expect(itemCapabilities({ name: 'Open floor space', description: 'Clear floor for bodyweight work. No pull-up bar.' })).toEqual([]);
    expect(itemCapabilities({ name: 'Doorway pull-up bar' })).toEqual(['PULL_UP_BAR']);
  });

  it('offers an angle or a hang only when an item allows it, bodyweight included', () => {
    expect(fitsGym(x('Decline dumbbell bench press', 'DUMBBELL'), home)).toBe(false);
    expect(fitsGym(x('Decline dumbbell bench press', 'DUMBBELL'), { ...home, capabilities: new Set([...home.capabilities, 'BENCH_DECLINE' as const]) })).toBe(true);
    expect(fitsGym(x('Incline dumbbell press', 'DUMBBELL'), home)).toBe(true);
    expect(fitsGym(x('Pull-up', 'BODYWEIGHT'), home)).toBe(false);
    expect(fitsGym(x('Pull-up', 'BODYWEIGHT'), { ...home, capabilities: new Set(['PULL_UP_BAR' as const]) })).toBe(true);
    expect(fitsGym(x('Pull-up', 'BODYWEIGHT'), null)).toBe(true);
    expect(fitsGym(x('Dumbbell bench press', 'DUMBBELL'), { types: new Set(['DUMBBELL']), names: ['Dumbbells'], capabilities: new Set() })).toBe(false);
  });
});
