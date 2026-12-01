import type { EquipmentType } from '@/lib/prisma-client';
import { db } from '@/lib/db';

// Whether an exercise can be done with a gym's equipment: the one rule for
// every suggestion (catalog substitutes, the exercise library, the voice
// coach). Pickers the trainee opens on purpose are never filtered.

export interface GymGear {
  types: Set<EquipmentType>;
  // Item names ("Kettlebells 8-24 kg", "Resistance bands"), read for the gear
  // that shares EquipmentType OTHER.
  names: string[];
}

// The OTHER gear we can name, keyed like the free-exercise-db equipment tag.
const GEAR_WORDS: Record<string, RegExp> = {
  kettlebells: /kettle ?bells?/i,
  bands: /\bband(s|ed)?\b/i,
  'medicine ball': /medicine ball|med ball|slam ball|wall ball/i,
  'exercise ball': /(exercise|stability|swiss|yoga) ball/i,
};

export interface GearNeed {
  name: string;
  equipmentType: EquipmentType;
  // The library's equipment tag, when known ("kettlebells", "other").
  equipment?: string | null;
}

// The OTHER gear an exercise needs: the library's tag when it is one we can
// name, else the first gear its name mentions ("Kettlebell swing"), else
// null for gear we cannot name (a sled, a tire, rings).
export function otherGear(x: GearNeed): string | null {
  if (x.equipment && GEAR_WORDS[x.equipment]) return x.equipment;
  for (const [gear, words] of Object.entries(GEAR_WORDS)) if (words.test(x.name)) return gear;
  return null;
}

// Words of four letters or more, to match unnamed gear by its item name:
// a "Prowler sled" item fits "Sled push".
function words(s: string): string[] {
  return s.toLowerCase().match(/[a-z]{4,}/g) ?? [];
}

// A gym with no equipment listed allows everything (gear null), as it
// always has for new users; bodyweight always fits. Typed gear needs that
// type. OTHER gear needs an item that names it, so an "Adjustable bench"
// saved as OTHER does not make kettlebell swings possible.
export function fitsGym(x: GearNeed, gear: GymGear | null): boolean {
  if (!gear) return true;
  if (x.equipmentType === 'BODYWEIGHT') return true;
  if (x.equipmentType !== 'OTHER') return gear.types.has(x.equipmentType);
  const named = otherGear(x);
  if (named) return gear.names.some((name) => GEAR_WORDS[named]!.test(name));
  const need = new Set(words(x.name));
  return gear.names.some((name) => words(name).some((w) => need.has(w)));
}

export async function gymGear(userId: string, gymId: string | null): Promise<GymGear | null> {
  if (!gymId) return null;
  const items = await db.gymEquipment.findMany({
    where: { gymId, gym: { userId } },
    select: { name: true, equipmentType: true },
  });
  if (items.length === 0) return null;
  return { types: new Set(items.map((i) => i.equipmentType)), names: items.map((i) => i.name) };
}
