-- Timed holds such as stretches (MOBILITY): additive only. A set on a
-- MOBILITY exercise stores its hold like a cardio set (durationSec, reps = 1,
-- weight = 0) without a distance. Existing rows are untouched.
-- Rollback: only possible while no row uses the value; recreate the enum
-- without MOBILITY and cast the columns back.

-- AlterEnum
ALTER TYPE "ExerciseCategory" ADD VALUE 'MOBILITY';
