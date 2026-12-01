import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { libraryImage, libraryImageUrl } from './exercise-library-media';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-media-'));
  vi.stubEnv('EXERCISE_LIBRARY_CACHE_DIR', dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const jpeg = (body = 'JPEGDATA') =>
  new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } });

describe('library pictures', () => {
  it('fetches from the pinned commit once, then serves from disk', async () => {
    const fetchImpl = vi.fn(async () => jpeg());
    expect(libraryImageUrl('Goblet_Squat', 1)).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/yuhonas\/free-exercise-db\/[0-9a-f]{40}\/exercises\/Goblet_Squat\/1\.jpg$/,
    );
    expect((await libraryImage('Goblet_Squat', 0, fetchImpl))?.toString()).toBe('JPEGDATA');
    expect((await libraryImage('Goblet_Squat', 0, fetchImpl))?.toString()).toBe('JPEGDATA');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses what is not an image, and does not cache it', async () => {
    const html = vi.fn(async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(await libraryImage('Goblet_Squat', 0, html)).toBeNull();
    const missing = vi.fn(async () => new Response('', { status: 404 }));
    expect(await libraryImage('Goblet_Squat', 0, missing)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
