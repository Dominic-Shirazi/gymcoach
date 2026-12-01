import type { EquipmentType, ExerciseCategory, MuscleGroup } from '@/lib/prisma-client';

// Maps one free-exercise-db entry to the shape GymCoach's exercise library
// ships (data/exercise-library.json, written by
// scripts/sync-exercise-library.ts). Pure, so the mapping is tested without
// the dataset.

export interface DatasetExercise {
  id: string;
  name: string;
  equipment: string | null;
  category: string;
  mechanic: string | null;
  level: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  images: string[];
}

export interface LibraryExercise {
  id: string;
  name: string;
  // The dataset's own equipment tag ("kettlebells", "bands"...), kept because
  // several of them share EquipmentType OTHER.
  equipment: string | null;
  equipmentType: EquipmentType;
  category: ExerciseCategory;
  muscleGroup: MuscleGroup;
  usesBodyweight: boolean;
  defaultRestSec: number;
  level: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  // Picture frames available (0 to 2), served by the exercise-media route.
  frames: number;
}

const EQUIPMENT: Record<string, EquipmentType> = {
  barbell: 'BARBELL',
  'e-z curl bar': 'BARBELL',
  dumbbell: 'DUMBBELL',
  cable: 'CABLE',
  machine: 'MACHINE',
  'body only': 'BODYWEIGHT',
};

const MUSCLES: Record<string, MuscleGroup> = {
  chest: 'CHEST',
  lats: 'BACK_WIDTH',
  'middle back': 'BACK_THICKNESS',
  traps: 'BACK_THICKNESS',
  'lower back': 'LOWER_BACK',
  biceps: 'BICEPS',
  triceps: 'TRICEPS',
  forearms: 'FOREARMS',
  quadriceps: 'QUADS',
  // No dedicated group, as for the built-in hip adduction machine.
  adductors: 'QUADS',
  hamstrings: 'HAMSTRINGS',
  glutes: 'GLUTES',
  abductors: 'GLUTES',
  calves: 'CALVES',
  abdominals: 'ABS',
};

function shoulderHead(name: string): MuscleGroup {
  const n = name.toLowerCase();
  if (/rear|reverse fly|face pull|bent[- ]over.*(raise|fly)|reverse flyes/.test(n)) return 'SHOULDERS_REAR';
  if (/lateral|side raise|side lateral|upright row/.test(n)) return 'SHOULDERS_LATERAL';
  return 'SHOULDERS_FRONT';
}

// Stretches are MOBILITY: each set is one timed hold, logged as a duration,
// with a short rest between holds.
export function toLibraryExercise(x: DatasetExercise): LibraryExercise {
  const cardio = x.category === 'cardio';
  const stretch = x.category === 'stretching';
  const primary = x.primaryMuscles[0] ?? '';
  const category: ExerciseCategory = cardio
    ? 'CARDIO'
    : stretch
      ? 'MOBILITY'
      : x.mechanic === 'isolation'
        ? 'ISOLATION'
        : 'COMPOUND';
  const equipmentType: EquipmentType = cardio ? 'CARDIO' : (EQUIPMENT[x.equipment ?? 'body only'] ?? 'OTHER');
  const heavy = x.category === 'powerlifting' || x.category === 'olympic weightlifting' || x.category === 'strongman';
  return {
    id: x.id,
    name: x.name,
    equipment: x.equipment,
    equipmentType,
    category,
    muscleGroup: primary === 'shoulders' ? shoulderHead(x.name) : (MUSCLES[primary] ?? 'OTHER'),
    usesBodyweight: equipmentType === 'BODYWEIGHT' && !stretch,
    defaultRestSec: stretch ? 15 : cardio ? 60 : heavy ? 180 : category === 'COMPOUND' ? 120 : 75,
    level: x.level,
    primaryMuscles: x.primaryMuscles,
    secondaryMuscles: x.secondaryMuscles,
    instructions: x.instructions,
    frames: Math.min(x.images.length, 2),
  };
}
