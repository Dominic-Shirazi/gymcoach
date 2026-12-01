import { getLibraryExercise } from '@/lib/exercise-library';
import { libraryImage } from '@/lib/exercise-library-media';

interface Params {
  params: Promise<{ id: string; frame: string }>;
}

// Public like the vendored frames under /exercise-media (see middleware).
export async function GET(_req: Request, props: Params) {
  const { id, frame } = await props.params;
  const exercise = getLibraryExercise(id);
  const n = frame === '0.jpg' ? 0 : frame === '1.jpg' ? 1 : -1;
  if (!exercise || n < 0 || n >= exercise.frames) return new Response('Not found.', { status: 404 });
  let bytes: Buffer | null = null;
  try {
    bytes = await libraryImage(exercise.id, n);
  } catch {
    bytes = null;
  }
  if (!bytes) return new Response('Picture unavailable.', { status: 502 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': 'image/jpeg',
      'content-length': String(bytes.length),
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}
