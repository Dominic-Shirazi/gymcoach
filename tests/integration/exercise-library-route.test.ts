import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/auth';

// The exercise library page's API: search the library and copy an exercise
// into the catalog on pick.

vi.mock('@/lib/auth', () => ({ getCurrentUserId: vi.fn() }));
const mockUserId = vi.mocked(getCurrentUserId);

import { GET, POST } from '@/app/api/exercise-library/route';

type Hit = {
  libraryId: string;
  name: string;
  category: string;
  instructions: string[];
  frames: string[];
  inCatalog: string | null;
};

const search = async (query: string) =>
  GET(new Request(`http://test.local/api/exercise-library?${query}`));
const add = (body: unknown) =>
  POST(
    new Request('http://test.local/api/exercise-library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => mockUserId.mockReset());

describe('/api/exercise-library', () => {
  it('searches, filters by the active gym and adds an exercise once', async () => {
    const user = await db.user.create({
      data: { email: 'library-route@test.dev', passwordHash: 'x' },
    });
    const gym = await db.gym.create({ data: { userId: user.id, name: 'Home' } });
    await db.gymEquipment.create({
      data: { gymId: gym.id, name: 'Dumbbells', equipmentType: 'DUMBBELL' },
    });
    await db.user.update({ where: { id: user.id }, data: { activeGymId: gym.id } });
    mockUserId.mockResolvedValue(user.id);

    const res = await search('query=hamstring&muscleGroup=HAMSTRINGS&category=MOBILITY');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { total: number; exercises: Hit[] };
    expect(body.total).toBeGreaterThan(0);
    const stretch = body.exercises.find((x) => x.libraryId === '90_90_Hamstring')!;
    expect(stretch).toMatchObject({ category: 'MOBILITY', inCatalog: null });
    expect(stretch.instructions.length).toBeGreaterThan(0);
    expect(stretch.frames[0]).toMatch(/^\/exercise-media\//);

    // Kettlebells are not in this gym.
    const fits = (await (await search('query=kettlebell&fitsGym=1')).json()) as { total: number };
    expect(fits.total).toBe(0);
    expect(
      ((await (await search('query=kettlebell')).json()) as { total: number }).total,
    ).toBeGreaterThan(0);

    const created = await add({ libraryId: '90_90_Hamstring' });
    expect(created.status).toBe(201);
    const { exercise } = (await created.json()) as { exercise: { id: string; category: string } };
    expect(exercise.category).toBe('MOBILITY');
    expect((await add({ libraryId: '90_90_Hamstring' })).status).toBe(200);
    const again = (await (await search('query=90%2F90')).json()) as { exercises: Hit[] };
    expect(again.exercises[0]!.inCatalog).toBe(exercise.id);
    expect(await db.exercise.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses a bad filter, an unknown exercise and a signed-out caller', async () => {
    const user = await db.user.create({
      data: { email: 'library-route-bad@test.dev', passwordHash: 'x' },
    });
    mockUserId.mockResolvedValue(user.id);
    expect((await search('muscleGroup=WINGS')).status).toBe(400);
    expect((await add({ libraryId: 'Not_A_Thing' })).status).toBe(404);
    expect((await add({})).status).toBe(400);
    mockUserId.mockResolvedValue(null);
    expect((await search('query=squat')).status).toBe(401);
  });
});
