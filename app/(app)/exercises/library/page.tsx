import { requireSession } from '@/lib/auth';
import { LIBRARY_SOURCE } from '@/lib/exercise-library';
import { LibraryView } from '@/components/exercises/library-view';

export default async function ExerciseLibraryPage() {
  await requireSession();
  return (
    <main className="flex-1 px-4 py-6">
      <LibraryView
        source={{
          name: LIBRARY_SOURCE.name,
          url: LIBRARY_SOURCE.url,
          license: LIBRARY_SOURCE.license,
        }}
      />
    </main>
  );
}
