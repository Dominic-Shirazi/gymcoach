import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/auth';
import { createGymCoachMcpServer } from '@/lib/mcp/server';
import { COACH_MEMORY_MAX } from '@/lib/schemas/coach-memory';

// What the voice coach remembers (lib/coach-memory.ts), through the coach
// page's routes and the MCP tools the voice coach calls, and the session
// target change behind "drop a set" (update_session_exercise).

vi.mock('@/lib/auth', () => ({ getCurrentUserId: vi.fn() }));
const mockUserId = vi.mocked(getCurrentUserId);

import { GET as listRoute, POST as addRoute } from '@/app/api/coach-memory/route';
import { DELETE as deleteRoute, PATCH as patchRoute } from '@/app/api/coach-memory/[id]/route';

function jsonReq(method: string, body: unknown): Request {
  return new Request('http://test.local/api/coach-memory', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const servers: Array<ReturnType<typeof createGymCoachMcpServer>> = [];
const clients: Client[] = [];

async function connect(userId: string, canWrite = true) {
  const server = createGymCoachMcpServer({
    principal: { tokenId: `token-${userId}-${canWrite}`, userId, canWrite },
    baseUrl: 'https://gymcoach.example',
  });
  const client = new Client({ name: 'coach-memory-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  servers.push(server);
  clients.push(client);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

async function call<T = Record<string, unknown>>(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  if (res.isError) throw new Error((res.content as Array<{ text?: string }>)[0]?.text ?? '');
  return res.structuredContent as T;
}

beforeEach(() => mockUserId.mockReset());
afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((c) => c.close()));
  await Promise.allSettled(servers.splice(0).map((s) => s.close()));
});

describe('coach memory routes', () => {
  it('adds, lists, corrects and forgets, each line kept once', async () => {
    const user = await db.user.create({ data: { email: 'memory-routes@test.dev', passwordHash: 'x' } });
    mockUserId.mockResolvedValue(user.id);

    const added = await addRoute(jsonReq('POST', { kind: 'INJURY', text: '  Left shoulder is cranky on overhead press ' }));
    expect(added.status).toBe(201);
    const memory = await added.json();
    expect(memory).toMatchObject({ kind: 'INJURY', text: 'Left shoulder is cranky on overhead press' });
    // The same line again is the same line.
    const again = await (await addRoute(jsonReq('POST', { kind: 'INJURY', text: 'left shoulder is cranky on overhead press' }))).json();
    expect(again.id).toBe(memory.id);

    const fixed = await patchRoute(jsonReq('PATCH', { text: 'Left shoulder is fine again' }), params(memory.id));
    expect((await fixed.json()).text).toBe('Left shoulder is fine again');
    expect((await (await listRoute()).json()).memories).toHaveLength(1);

    expect((await deleteRoute(jsonReq('DELETE', {}), params(memory.id))).status).toBe(200);
    expect((await (await listRoute()).json()).memories).toEqual([]);
  });

  it("refuses an empty line, a full list and another user's line", async () => {
    const user = await db.user.create({ data: { email: 'memory-bounds@test.dev', passwordHash: 'x' } });
    const other = await db.user.create({ data: { email: 'memory-other@test.dev', passwordHash: 'x' } });
    const theirs = await db.coachMemory.create({ data: { userId: other.id, kind: 'OTHER', text: 'theirs' } });
    mockUserId.mockResolvedValue(user.id);

    expect((await addRoute(jsonReq('POST', { kind: 'OTHER', text: '   ' }))).status).toBe(400);
    expect((await addRoute(jsonReq('POST', { kind: 'NOPE', text: 'x' }))).status).toBe(400);
    expect((await patchRoute(jsonReq('PATCH', { text: 'mine now' }), params(theirs.id))).status).toBe(404);
    expect((await deleteRoute(jsonReq('DELETE', {}), params(theirs.id))).status).toBe(404);
    expect(await db.coachMemory.findUnique({ where: { id: theirs.id } })).toMatchObject({ text: 'theirs' });

    await db.coachMemory.createMany({
      data: Array.from({ length: COACH_MEMORY_MAX }, (_, i) => ({ userId: user.id, kind: 'OTHER' as const, text: `line ${i}` })),
    });
    expect((await addRoute(jsonReq('POST', { kind: 'OTHER', text: 'one more' }))).status).toBe(409);
  });
});

describe('coach memory MCP tools', () => {
  it('remembers, lists and forgets for the token owner, and a read-only token only reads', async () => {
    const user = await db.user.create({ data: { email: 'memory-mcp@test.dev', passwordHash: 'x' } });
    const client = await connect(user.id);
    const saved = await call<{ memory: { id: string } }>(client, 'remember', { kind: 'MUSIC', text: 'Likes Pitbull radio on chest day' });
    const list = await call<{ memories: Array<{ id: string; kind: string; text: string }> }>(client, 'list_coach_memory');
    expect(list.memories).toEqual([expect.objectContaining({ id: saved.memory.id, kind: 'MUSIC', text: 'Likes Pitbull radio on chest day' })]);

    const reader = await connect(user.id, false);
    expect((await call<{ memories: unknown[] }>(reader, 'list_coach_memory')).memories).toHaveLength(1);
    await expect(call(reader, 'remember', { kind: 'OTHER', text: 'nope' })).rejects.toThrow(/read-only/);
    await expect(call(reader, 'forget', { confirmed: true, memoryId: saved.memory.id })).rejects.toThrow(/read-only/);

    await call(client, 'forget', { confirmed: true, memoryId: saved.memory.id });
    expect((await call<{ memories: unknown[] }>(client, 'list_coach_memory')).memories).toEqual([]);
    await expect(call(client, 'forget', { confirmed: true, memoryId: saved.memory.id })).rejects.toThrow(/not found/i);
  });
});

describe('update_session_exercise', () => {
  async function seed(email: string) {
    const user = await db.user.create({ data: { email, passwordHash: 'x', unit: 'LB' } });
    const press = await db.exercise.create({
      data: { userId: user.id, name: 'Bench press', muscleGroup: 'CHEST', category: 'COMPOUND', equipmentType: 'BARBELL' },
    });
    const program = await db.program.create({ data: { userId: user.id, name: 'Home', phase: 'Hypertrophy', isActive: true } });
    const workout = await db.workout.create({
      data: {
        programId: program.id,
        name: 'Push',
        order: 0,
        exercises: {
          create: [{ exerciseId: press.id, order: 0, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10, targetRIR: 2, restSec: 120 }],
        },
      },
    });
    return { user, workout };
  }
  type Row = { targetSets: number; targetRepsMin: number; targetRepsMax: number; complete: boolean };
  const programRow = (workoutId: string) => db.programExercise.findFirstOrThrow({ where: { workoutId } });

  it('drops a set for today only, or changes the saved workout from now on', async () => {
    const { user, workout } = await seed('retarget@test.dev');
    const client = await connect(user.id);
    await call(client, 'start_session', { workoutId: workout.id });

    const today = await call<{ exercises: Row[] }>(client, 'update_session_exercise', { targetSets: 2, scope: 'today' });
    expect(today.exercises[0]).toMatchObject({ targetSets: 2, targetRepsMin: 8 });
    expect((await programRow(workout.id)).targetSets).toBe(3);

    const forward = await call<{ exercises: Row[] }>(client, 'update_session_exercise', { targetRepsMin: 10, targetRepsMax: 12, scope: 'program' });
    expect(forward.exercises[0]).toMatchObject({ targetSets: 2, targetRepsMin: 10, targetRepsMax: 12 });
    expect(await programRow(workout.id)).toMatchObject({ targetSets: 3, targetRepsMin: 10, targetRepsMax: 12 });

    // Fewer sets than are done leaves the exercise complete.
    await call(client, 'log_set', { weight: 135, reps: 10 });
    const done = await call<{ exercises: Row[] }>(client, 'update_session_exercise', { targetSets: 1, scope: 'today' });
    expect(done.exercises[0]).toMatchObject({ targetSets: 1, complete: true });
  });

  it('changes the program row before any copy, and refuses a backwards rep range or no change', async () => {
    const { user, workout } = await seed('retarget-program@test.dev');
    const client = await connect(user.id);
    const started = await call<{ session: { id: string } }>(client, 'start_session', { workoutId: workout.id });
    await call(client, 'update_session_exercise', { targetSets: 4, scope: 'program' });
    expect((await programRow(workout.id)).targetSets).toBe(4);
    expect(await db.sessionExercise.count({ where: { sessionId: started.session.id } })).toBe(0);

    await expect(call(client, 'update_session_exercise', { targetRepsMin: 12, scope: 'today' })).rejects.toThrow(/targetRepsMax/);
    await expect(call(client, 'update_session_exercise', { scope: 'today' })).rejects.toThrow(/Nothing to change/);
  });
});
