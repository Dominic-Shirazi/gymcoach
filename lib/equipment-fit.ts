import type { EquipmentCapability, EquipmentType } from '@/lib/prisma-client';
import { db } from '@/lib/db';

// Whether an exercise can be done with a gym's equipment: the one rule for
// every suggestion (catalog substitutes, the exercise library, the voice
// coach). Pickers the trainee opens on purpose are never filtered.

export interface GymGear {
  types: Set<EquipmentType>;
  // Item names ("Kettlebells 8-24 kg", "Resistance bands"), read for the gear
  // that shares EquipmentType OTHER.
  names: string[];
  // What the items allow beyond their types: bench angles, a pull-up bar.
  capabilities: Set<EquipmentCapability>;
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

// What an exercise needs beyond its equipment type, read from its name: a
// bench at an angle, or a bar to hang from. Incline and decline push-ups
// use any step or box, and a machine brings its own seat.
export function exerciseNeeds(x: GearNeed): EquipmentCapability[] {
  const name = x.name.toLowerCase();
  const needs: EquipmentCapability[] = [];
  if (x.equipmentType === 'MACHINE' || x.equipmentType === 'CARDIO') return needs;
  const pushUp = /push[ -]?ups?\b|pushups?\b/.test(name);
  if (/\bdecline\b/.test(name) && !pushUp) needs.push('BENCH_DECLINE');
  else if (/\bincline\b/.test(name) && !pushUp && !/treadmill|walk/.test(name)) needs.push('BENCH_INCLINE');
  else if (/\b(flat )?bench\b/.test(name) && !/bench (dips?|sprint)/.test(name)) needs.push('BENCH_FLAT');
  if (
    (x.equipmentType === 'BODYWEIGHT' || x.equipmentType === 'OTHER') &&
    /\b(pull|chin)[ -]?ups?\b|\bchins?\b|\bhanging\b|muscle[ -]?ups?\b|toes[ -]to[ -]bar/.test(name)
  ) {
    needs.push('PULL_UP_BAR');
  }
  return needs;
}

// An item's capabilities: the saved ones, or, when none are saved, what its
// name and description say ("Adjustable bench. Positions: incline, flat,
// steep decline."). A clause that says no or without is skipped, so "No
// pull-up bar" does not add one.
export function itemCapabilities(item: {
  name: string;
  description?: string | null;
  capabilities?: EquipmentCapability[];
}): EquipmentCapability[] {
  if (item.capabilities && item.capabilities.length > 0) return item.capabilities;
  const text = [item.name, item.description ?? '']
    .join('. ')
    .toLowerCase()
    .split(/[.;,\n]/)
    .filter((clause) => !/\b(no|not|without)\b/.test(clause))
    .join('. ');
  const caps = new Set<EquipmentCapability>();
  if (/\bbench\b/.test(text)) {
    const adjustable = /adjustable|\bfid\b/.test(text);
    if (adjustable || /\bflat\b/.test(text) || !/incline|decline/.test(text)) caps.add('BENCH_FLAT');
    if (adjustable || /\bincline\b/.test(text)) caps.add('BENCH_INCLINE');
    if (/\bdecline\b/.test(text)) caps.add('BENCH_DECLINE');
  }
  if (/(pull|chin)[ -]?up (bar|station)|power tower/.test(text)) caps.add('PULL_UP_BAR');
  return [...caps];
}

// A gym with no equipment listed allows everything (gear null), as it
// always has for new users. What the name says it needs comes first (a
// decline bench, a pull-up bar); then bodyweight always fits, typed gear
// needs that type, and OTHER gear needs an item that names it, so an
// "Adjustable bench" saved as OTHER does not make kettlebell swings possible.
export function fitsGym(x: GearNeed, gear: GymGear | null): boolean {
  if (!gear) return true;
  if (!exerciseNeeds(x).every((need) => gear.capabilities.has(need))) return false;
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
    select: { name: true, equipmentType: true, description: true, capabilities: true },
  });
  if (items.length === 0) return null;
  return {
    types: new Set(items.map((i) => i.equipmentType)),
    names: items.map((i) => i.name),
    capabilities: new Set(items.flatMap(itemCapabilities)),
  };
}
