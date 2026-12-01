import guides from '@/data/exercise-guides.json';
import { findLibraryExerciseByName, LIBRARY_SOURCE, libraryFrames } from '@/lib/exercise-library';
import { getExerciseMedia } from '@/lib/exercise-media';

// How to do an exercise: free-exercise-db's steps and muscles for the same
// dataset exercise as its pictures (see scripts/sync-exercise-media.mjs).
// approximate: the pictures and steps show a close variant, not this exact
// exercise, so a coach should say so or leave the steps out.

export interface ExerciseGuide {
  datasetId: string;
  instructions: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  frames: string[];
  approximate: boolean;
  source: { name: string; url: string; license: string };
}

const byDatasetId: Record<string, { instructions: string[]; primaryMuscles: string[]; secondaryMuscles: string[] }> =
  guides.guides;

// The built-in picture set first; otherwise an exercise added from the
// library (lib/exercise-library.ts), found by its library name.
export function getExerciseGuide(name: string): ExerciseGuide | null {
  const media = getExerciseMedia(name);
  const guide = media ? byDatasetId[media.datasetId] : undefined;
  if (media && guide) return { ...guide, ...media };
  const x = findLibraryExerciseByName(name);
  if (!x) return null;
  const { commit: _commit, ...source } = LIBRARY_SOURCE;
  return {
    datasetId: x.id,
    instructions: x.instructions,
    primaryMuscles: x.primaryMuscles,
    secondaryMuscles: x.secondaryMuscles,
    frames: libraryFrames(x),
    approximate: false,
    source,
  };
}
