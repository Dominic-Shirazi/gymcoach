import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { toLibraryExercise, type DatasetExercise } from '../lib/exercise-library-import';

// Writes data/exercise-library.json from a free-exercise-db checkout:
//   npx tsx scripts/sync-exercise-library.ts /path/to/free-exercise-db
// Pictures are not copied: the app fetches them from the same commit on
// first view (app/exercise-media/library).

const sourceRoot = path.resolve(process.argv[2] ?? '');
const file = path.join(sourceRoot, 'dist', 'exercises.json');
if (!process.argv[2] || !fs.existsSync(file)) throw new Error('Pass the path to a free-exercise-db checkout.');

const commit = execFileSync('git', ['-C', sourceRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dataset = JSON.parse(fs.readFileSync(file, 'utf8')) as DatasetExercise[];
const exercises = dataset.flatMap((x) => toLibraryExercise(x) ?? []).sort((a, b) => a.name.localeCompare(b.name));

fs.writeFileSync(
  'data/exercise-library.json',
  `${JSON.stringify(
    {
      source: {
        id: 'free-exercise-db',
        name: 'free-exercise-db',
        url: 'https://github.com/yuhonas/free-exercise-db',
        license: 'Public domain (Unlicense)',
        commit,
      },
      exercises,
    },
    null,
    1,
  )}\n`,
);
console.log(`Wrote ${exercises.length} of ${dataset.length} exercises (stretches left out) from ${commit}.`);
