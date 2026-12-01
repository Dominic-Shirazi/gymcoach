import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LIBRARY_SOURCE } from '@/lib/exercise-library';

// Library pictures, fetched from free-exercise-db at the pinned commit on
// first view and kept on disk, instead of committing about 1,500 images.
// The id is checked against the library before it gets here.

const MAX_BYTES = 2 * 1024 * 1024;
const cacheDir = () => process.env.EXERCISE_LIBRARY_CACHE_DIR || path.join(os.tmpdir(), 'gymcoach-exercise-library');

export function libraryImageUrl(id: string, frame: number): string {
  return `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${LIBRARY_SOURCE.commit}/exercises/${encodeURIComponent(id)}/${frame}.jpg`;
}

export async function libraryImage(
  id: string,
  frame: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer | null> {
  const file = path.join(cacheDir(), `${id}-${frame}.jpg`);
  try {
    return await fs.readFile(file);
  } catch {
    // Not cached yet.
  }
  const res = await fetchImpl(libraryImageUrl(id, frame), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
  await fs.mkdir(cacheDir(), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, file);
  return bytes;
}
