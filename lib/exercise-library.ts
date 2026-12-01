import type { EquipmentType, ExerciseCategory, MuscleGroup } from '@/lib/prisma-client';
import library from '@/data/exercise-library.json';
import mediaCatalog from '@/data/exercise-media.json';
import { db } from '@/lib/db';
import { getExerciseMedia } from '@/lib/exercise-media';
import type { LibraryExercise } from '@/lib/exercise-library-import';

// The free-exercise-db library (data/exercise-library.json): about 750
// exercises anyone can browse and add to their own catalog. Nothing is
// copied into a user's exercises until they pick one, so catalogs stay
// short and existing exercises and history are never touched.

export const LIBRARY_SOURCE = library.source;
export const LIBRARY_SEARCH_MAX = 50;

const exercises = library.exercises as LibraryExercise[];
const byId = new Map(exercises.map((x) => [x.id, x]));

function normalize(name: string): string {
  return name.trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
}
const byName = new Map(exercises.map((x) => [normalize(x.name), x]));

export function getLibraryExercise(id: string): LibraryExercise | null {
  return byId.get(id) ?? null;
}

// A user exercise added from the library keeps the library's name, which
// is how its guide and pictures are found again.
export function findLibraryExerciseByName(name: string): LibraryExercise | null {
  return byName.get(normalize(name)) ?? null;
}

// Frames already vendored for the built-in catalog are served as files; the
// rest come through app/exercise-media/library, fetched on first view.
const vendoredIds = new Set(mediaCatalog.groups.map((g) => g.datasetId));

export function libraryFrames(x: LibraryExercise): string[] {
  const dir = vendoredIds.has(x.id) ? 'free-exercise-db' : 'library';
  return Array.from({ length: x.frames }, (_, n) => `/exercise-media/${dir}/${x.id}/${n}.jpg`);
}

export interface GymGear {
  types: Set<EquipmentType>;
  // Item names ("Kettlebells 8-24 kg", "Resistance bands"), read for the gear
  // that shares EquipmentType OTHER.
  names: string[];
}

const GEAR_WORDS: Record<string, RegExp> = {
  kettlebells: /kettle ?bells?/i,
  bands: /\bbands?\b/i,
  'medicine ball': /medicine ball|med ball|slam ball|wall ball/i,
  'exercise ball': /(exercise|stability|swiss|yoga) ball/i,
};

// Whether a library exercise can be done with a gym's equipment. A gym with
// no equipment listed allows everything, as for the built-in catalog;
// bodyweight always fits. An OTHER exercise fits only when an item's name
// names its gear: an "Adjustable bench" saved as OTHER does not make
// kettlebell swings possible.
export function libraryFitsGym(x: LibraryExercise, gear: GymGear | null): boolean {
  if (!gear) return true;
  if (x.equipmentType === 'BODYWEIGHT') return true;
  if (x.equipmentType === 'OTHER') {
    const words = x.equipment ? GEAR_WORDS[x.equipment] : undefined;
    return words != null && gear.names.some((name) => words.test(name));
  }
  return gear.types.has(x.equipmentType);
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

export interface LibrarySearch {
  query?: string;
  muscleGroup?: MuscleGroup;
  category?: ExerciseCategory;
  equipmentType?: EquipmentType;
  equipment?: string;
  gear?: GymGear | null;
  limit?: number;
}

// Every word of the query in the name; beginner-friendly exercises first.
export function searchLibrary(input: LibrarySearch): { total: number; exercises: LibraryExercise[] } {
  const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const levels: Record<string, number> = { beginner: 0, intermediate: 1, expert: 2 };
  const hits = exercises
    .filter(
      (x) =>
        words.every((w) => x.name.toLowerCase().includes(w)) &&
        (!input.muscleGroup || x.muscleGroup === input.muscleGroup) &&
        (!input.category || x.category === input.category) &&
        (!input.equipmentType || x.equipmentType === input.equipmentType) &&
        (!input.equipment || x.equipment === input.equipment) &&
        libraryFitsGym(x, input.gear ?? null),
    )
    .sort((a, b) => (levels[a.level] ?? 1) - (levels[b.level] ?? 1) || a.name.localeCompare(b.name));
  return { total: hits.length, exercises: hits.slice(0, Math.min(input.limit ?? 20, LIBRARY_SEARCH_MAX)) };
}

// The user's exercise that already stands for a library one: the same name,
// or a built-in exercise pictured by the same dataset entry ("Goblet squat"
// for Goblet_Squat).
function ownedMatch<T extends { name: string }>(x: LibraryExercise, owned: T[]): T | null {
  return owned.find((e) => normalize(e.name) === normalize(x.name) || getExerciseMedia(e.name)?.datasetId === x.id) ?? null;
}

export async function ownedLibraryIds(userId: string, xs: LibraryExercise[]): Promise<Map<string, string>> {
  const owned = await db.exercise.findMany({ where: { userId }, select: { id: true, name: true } });
  const out = new Map<string, string>();
  for (const x of xs) {
    const match = ownedMatch(x, owned);
    if (match) out.set(x.id, match.id);
  }
  return out;
}

// Copies a library exercise into the user's catalog, or returns the one
// they already have.
export async function addLibraryExercise(userId: string, libraryId: string) {
  const x = getLibraryExercise(libraryId);
  if (!x) throw new Error('Library exercise not found.');
  const select = { id: true, name: true, muscleGroup: true, category: true, equipmentType: true, usesBodyweight: true, defaultRestSec: true } as const;
  const owned = await db.exercise.findMany({ where: { userId }, select });
  const existing = ownedMatch(x, owned);
  if (existing) return { created: false, exercise: existing };
  const exercise = await db.exercise.create({
    data: {
      userId,
      name: x.name,
      muscleGroup: x.muscleGroup,
      category: x.category,
      equipmentType: x.equipmentType,
      usesBodyweight: x.usesBodyweight,
      defaultRestSec: x.defaultRestSec,
    },
    select,
  });
  return { created: true, exercise };
}

// Library stand-ins for an exercise: same muscle group, doable in the gym,
// not already in the user's catalog. Same category first, then easier ones.
export async function findLibrarySubstitutes(
  userId: string,
  input: { exerciseId: string; gymId: string | null; limit: number },
) {
  const target = await db.exercise.findFirst({
    where: { id: input.exerciseId, userId },
    select: { muscleGroup: true, category: true },
  });
  if (!target) return [];
  const gear = await gymGear(userId, input.gymId);
  const { exercises: hits } = searchLibrary({ muscleGroup: target.muscleGroup, gear, limit: LIBRARY_SEARCH_MAX });
  const owned = await ownedLibraryIds(userId, hits);
  return hits
    .filter((x) => !owned.has(x.id))
    .sort((a, b) => Number(b.category === target.category) - Number(a.category === target.category))
    .slice(0, input.limit)
    .map(libraryView);
}

export function libraryView(x: LibraryExercise) {
  return {
    libraryId: x.id,
    name: x.name,
    equipment: x.equipment,
    equipmentType: x.equipmentType,
    category: x.category,
    muscleGroup: x.muscleGroup,
    level: x.level,
    primaryMuscles: x.primaryMuscles,
    secondaryMuscles: x.secondaryMuscles,
  };
}
