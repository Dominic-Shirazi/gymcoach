import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { createGymCoachMcpServer } from '@/lib/mcp/server';
import { lbToKg } from '@/lib/units';

// The live-session MCP tools a voice coach drives during a workout. They write
// through lib/live-session.ts like the REST routes, so these tests check the
// tool contract (targets, units, notes, ownership, write gating) on a real
// database. Set parsing runs on the deterministic demo provider.

const savedProvider = process.env.LLM_PROVIDER;
beforeAll(() => {
  process.env.LLM_PROVIDER = 'demo';
});
afterAll(() => {
  if (savedProvider === undefined) delete process.env.LLM_PROVIDER;
  else process.env.LLM_PROVIDER = savedProvider;
});

const servers: Array<ReturnType<typeof createGymCoachMcpServer>> = [];
const clients: Client[] = [];

async function connect(userId: string, canWrite = true) {
  const server = createGymCoachMcpServer({
    principal: { tokenId: `token-${userId}-${canWrite}`, userId, canWrite },
    baseUrl: 'https://gymcoach.example',
  });
  const client = new Client({ name: 'live-session-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  servers.push(server);
  clients.push(client);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((client) => client.close()));
  await Promise.allSettled(servers.splice(0).map((server) => server.close()));
});

interface SetView {
  setId: string;
  setNumber: number;
  weightKg: number;
  weight: number;
  reps: number;
  rir: number | null;
  notes: string | null;
}

interface State {
  ok?: boolean;
  created?: boolean;
  session: {
    id: string;
    startedAt: string;
    finishedAt: string | null;
    notes: string | null;
  } | null;
  unit: string;
  currentExerciseIndex: number | null;
  nextSet: {
    programExerciseId: string;
    exerciseName: string;
    setNumber: number;
    weightKg: number | null;
    weight: number | null;
    reps: number | null;
    rir: number | null;
    toFailure: boolean;
    restSec: number;
  } | null;
  lastSet: SetView | null;
  rest: { endsAt: string; remainingSec: number } | null;
  exercises: Array<{
    programExerciseId: string;
    name: string;
    toFailure: boolean;
    formCue: string | null;
    workingSetsDone: number;
    complete: boolean;
    sets: SetView[];
    lastTime: {
      sessionStartedAt: string;
      sets: Array<{ weight: number; reps: number; rir: number | null }>;
    } | null;
  }>;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  if (res.isError) {
    const text = (res.content as Array<{ text?: string }>)[0]?.text ?? '';
    throw new Error(text);
  }
  return res.structuredContent as unknown as State;
}

async function seed(email: string) {
  const user = await db.user.create({ data: { email, passwordHash: 'x', unit: 'LB' } });
  const press = await db.exercise.create({
    data: {
      userId: user.id,
      name: 'Seated dumbbell overhead press',
      muscleGroup: 'SHOULDERS_FRONT',
      category: 'COMPOUND',
      equipmentType: 'DUMBBELL',
      notes: 'Brace, press straight up, no back arch.',
    },
  });
  const curl = await db.exercise.create({
    data: {
      userId: user.id,
      name: 'Hammer curl',
      muscleGroup: 'BICEPS',
      category: 'ISOLATION',
      equipmentType: 'DUMBBELL',
    },
  });
  const program = await db.program.create({
    data: { userId: user.id, name: 'Home', phase: 'Hypertrophy', isActive: true },
  });
  const workout = await db.workout.create({
    data: {
      programId: program.id,
      name: 'Upper',
      order: 0,
      exercises: {
        create: [
          {
            exerciseId: press.id,
            order: 0,
            targetSets: 2,
            targetRepsMin: 6,
            targetRepsMax: 10,
            targetRIR: 2,
            restSec: 120,
          },
          {
            exerciseId: curl.id,
            order: 1,
            targetSets: 1,
            targetRepsMin: 8,
            targetRepsMax: 12,
            targetRIR: 0,
            restSec: 60,
          },
        ],
      },
    },
  });
  return { user, press, curl, workout };
}

describe('GymCoach MCP live session', () => {
  it('starts, announces targets, logs, corrects, deletes and finishes a session', async () => {
    const { user, workout } = await seed('mcp-live-owner@test.dev');
    const client = await connect(user.id);

    // Nothing in progress yet.
    expect((await call(client, 'get_session_state')).session).toBeNull();

    const started = await call(client, 'start_session', { workoutId: workout.id });
    expect(started.created).toBe(true);
    const sessionId = started.session!.id;
    expect(started.unit).toBe('lb');
    expect(started.currentExerciseIndex).toBe(0);
    expect(started.exercises[0]).toMatchObject({
      name: 'Seated dumbbell overhead press',
      formCue: 'Brace, press straight up, no back arch.',
      toFailure: false,
      complete: false,
    });
    expect(started.exercises[1]!.toFailure).toBe(true);
    // No history: the logger's default, middle of the range at the target RIR.
    expect(started.nextSet).toMatchObject({
      exerciseName: 'Seated dumbbell overhead press',
      setNumber: 1,
      weightKg: 0,
      reps: 8,
      rir: 2,
      toFailure: false,
      restSec: 120,
    });

    // A second start resumes the same session.
    const resumed = await call(client, 'start_session', { workoutId: workout.id });
    expect(resumed.created).toBe(false);
    expect(resumed.session!.id).toBe(sessionId);

    // A structured set in the trainee's unit (lb) is stored in kg.
    const logged = await call(client, 'log_set', { weight: 40, reps: 6, rir: 1 });
    expect(logged.lastSet).toMatchObject({ setNumber: 1, reps: 6, rir: 1, weight: 40 });
    expect(logged.lastSet!.weightKg).toBeCloseTo(lbToKg(40), 5);
    expect(logged.exercises[0]!.workingSetsDone).toBe(1);
    expect(logged.nextSet).toMatchObject({
      setNumber: 2,
      exerciseName: 'Seated dumbbell overhead press',
    });
    // The intra-set recommendation keeps the logged load in range.
    expect(logged.nextSet!.weightKg).toBeGreaterThan(0);
    expect(logged.rest?.remainingSec).toBeGreaterThan(0);

    // A spoken set is parsed (demo: 100 x 8 at RIR 2) and keeps its words.
    const spoken = 'did eight at a hundred, left shoulder felt off';
    const fromText = (await call(client, 'log_set_from_text', { text: spoken })) as State & {
      parsed: unknown;
    };
    expect(fromText.parsed).toEqual({ kind: 'strength', weight: 100, reps: 8, rir: 2 });
    expect(fromText.lastSet).toMatchObject({ setNumber: 2, reps: 8, rir: 2, notes: spoken });
    expect(fromText.lastSet!.weightKg).toBeCloseTo(lbToKg(100), 5);
    // Two working sets done: the curl (to failure) is now current.
    expect(fromText.exercises[0]!.complete).toBe(true);
    expect(fromText.nextSet).toMatchObject({ exerciseName: 'Hammer curl', toFailure: true });

    // Text that is not a set logs nothing.
    await expect(call(client, 'log_set_from_text', { text: 'UNPARSEABLE' })).rejects.toThrow(
      /Nothing was logged/,
    );
    expect(await db.set.count({ where: { sessionId } })).toBe(2);

    // Correct the last set: only the given field changes.
    const edited = await call(client, 'edit_last_set', { reps: 7 });
    expect(edited.lastSet).toMatchObject({ setNumber: 2, reps: 7, rir: 2 });
    expect(edited.lastSet!.weightKg).toBeCloseTo(lbToKg(100), 5);

    // An earlier set by its id ("set 1 was 9"): that set changes, the last one does not.
    const firstId = edited.exercises[0]!.sets[0]!.setId;
    const earlier = await call(client, 'edit_last_set', { setId: firstId, reps: 9 });
    expect(earlier.exercises[0]!.sets.map((set) => set.reps)).toEqual([9, 7]);
    expect(earlier.lastSet).toMatchObject({ setNumber: 2, reps: 7 });
    const otherSession = await db.set.findFirst({ where: { NOT: { sessionId } } });
    await expect(
      call(client, 'edit_last_set', { setId: otherSession?.id ?? 'cxxxxxxxxxxxxxxxxxxxxxxxx', reps: 5 }),
    ).rejects.toThrow(/not in this session/);

    // Deleting needs the trainee's confirmation.
    const refused = await client.callTool({ name: 'delete_last_set', arguments: {} });
    expect(refused.isError).toBe(true);
    const deleted = (await call(client, 'delete_last_set', { confirmed: true })) as State & {
      deleted: SetView;
    };
    expect(deleted.deleted.setNumber).toBe(2);
    expect(deleted.exercises[0]!.workingSetsDone).toBe(1);
    expect(deleted.nextSet).toMatchObject({
      setNumber: 2,
      exerciseName: 'Seated dumbbell overhead press',
    });

    const finished = (await call(client, 'finish_session', {
      notes: 'Short on time.',
    })) as unknown as {
      finishedAt: string | null;
      setsLogged: number;
    };
    expect(finished.finishedAt).not.toBeNull();
    expect(finished.setsLogged).toBe(1);
    const row = await db.session.findUnique({ where: { id: sessionId } });
    expect(row?.finishedAt).not.toBeNull();
    expect(row?.notes).toBe('Short on time.');

    // Nothing in progress any more; a finished session takes no new set.
    expect((await call(client, 'get_session_state')).session).toBeNull();
    await expect(call(client, 'log_set', { sessionId, weight: 40, reps: 6 })).rejects.toThrow(
      /already finished|Every exercise is complete/,
    );
  });

  it('lists the workouts to start, with the session in progress and the one to offer', async () => {
    const { user, workout } = await seed('mcp-list-workouts@test.dev');
    const second = await db.workout.create({ data: { programId: workout.programId, name: 'Lower', order: 1 } });
    const client = await connect(user.id, false);
    type List = {
      program: { name: string } | null;
      workouts: Array<{ id: string; name: string; exerciseCount: number; estMinutes: number; lastDoneAt: string | null }>;
      inProgress: { sessionId: string; workoutId: string } | null;
      suggestedWorkoutId: string | null;
    };
    const list = (await call(client, 'list_workouts', { timeZone: 'America/Los_Angeles' })) as unknown as List;
    expect(list.program!.name).toBe('Home');
    // 2 sets x (45 + 120) + 1 set x (45 + 60) = 435 s.
    expect(list.workouts.map((w) => [w.name, w.exerciseCount, w.estMinutes])).toEqual([
      ['Upper', 2, 8],
      ['Lower', 0, 0],
    ]);
    expect(list.inProgress).toBeNull();
    // Nothing done yet, and the empty day is never offered.
    expect(list.suggestedWorkoutId).toBe(workout.id);
    expect(second.id).toBeTruthy();

    const writer = await connect(user.id);
    const started = await call(writer, 'start_session', { workoutId: workout.id });
    const during = (await call(client, 'list_workouts')) as unknown as List;
    expect(during.inProgress).toMatchObject({ sessionId: started.session!.id, workoutId: workout.id });
    expect(during.suggestedWorkoutId).toBe(workout.id);

    await db.session.update({ where: { id: started.session!.id }, data: { finishedAt: new Date() } });
    const after = (await call(client, 'list_workouts')) as unknown as List;
    expect(after.inProgress).toBeNull();
    expect(after.workouts[0]!.lastDoneAt).not.toBeNull();

    // A stranger's token sees only its own (empty) program.
    const stranger = await db.user.create({ data: { email: 'mcp-list-stranger@test.dev', passwordHash: 'x' } });
    const theirs = (await call(await connect(stranger.id, false), 'list_workouts')) as unknown as List;
    expect(theirs).toEqual({ program: null, workouts: [], inProgress: null, suggestedWorkoutId: null });
  });

  it('searches the exercise library and adds an exercise to the catalog once', async () => {
    const { user } = await seed('mcp-library@test.dev');
    const gym = await db.gym.create({ data: { userId: user.id, name: 'Home' } });
    await db.gymEquipment.createMany({
      data: [
        { gymId: gym.id, name: 'Dumbbells', equipmentType: 'DUMBBELL' },
        { gymId: gym.id, name: 'Resistance bands', equipmentType: 'OTHER' },
      ],
    });
    await db.user.update({ where: { id: user.id }, data: { activeGymId: gym.id } });
    const client = await connect(user.id);
    type Hit = { libraryId: string; name: string; equipment: string | null; frames: string[]; inCatalog: string | null };
    const search = async (args: Record<string, unknown>) =>
      (await call(client, 'search_exercise_library', args)) as unknown as { total: number; exercises: Hit[] };

    // Bands are in this gym, kettlebells are not.
    expect((await search({ equipment: 'bands', fitsActiveGym: true })).total).toBeGreaterThan(0);
    expect((await search({ equipment: 'kettlebells', fitsActiveGym: true })).total).toBe(0);
    expect((await search({ equipment: 'kettlebells' })).total).toBeGreaterThan(0);

    const [press] = (await search({ query: 'alternating kettlebell press' })).exercises;
    expect(press).toMatchObject({ libraryId: 'Alternating_Kettlebell_Press', inCatalog: null });
    expect(press!.frames[0]).toMatch(/\/exercise-media\/library\/Alternating_Kettlebell_Press\/0\.jpg$/);

    const added = (await call(client, 'add_library_exercise', { confirmed: true, libraryId: press!.libraryId })) as unknown as {
      created: boolean;
      exercise: { id: string; name: string; equipmentType: string; muscleGroup: string };
    };
    expect(added).toMatchObject({ created: true, exercise: { name: press!.name, equipmentType: 'OTHER' } });
    const again = (await call(client, 'add_library_exercise', { confirmed: true, libraryId: press!.libraryId })) as unknown as {
      created: boolean;
      exercise: { id: string };
    };
    expect(again).toMatchObject({ created: false, exercise: { id: added.exercise.id } });
    expect((await search({ query: 'alternating kettlebell press' })).exercises[0]!.inCatalog).toBe(added.exercise.id);

    // Its guide comes from the library.
    const guide = (await call(client, 'get_exercise_guide', { exerciseId: added.exercise.id })) as unknown as {
      guide: { instructions: string[]; frames: string[] };
    };
    expect(guide.guide.instructions.length).toBeGreaterThan(0);

    // A built-in exercise pictured by the same dataset entry counts as owned.
    const goblet = await db.exercise.create({
      data: { userId: user.id, name: 'Goblet squat', muscleGroup: 'QUADS', category: 'COMPOUND', equipmentType: 'DUMBBELL' },
    });
    const viaPicture = (await call(client, 'add_library_exercise', { confirmed: true, libraryId: 'Goblet_Squat' })) as unknown as {
      created: boolean;
      exercise: { id: string };
    };
    expect(viaPicture).toMatchObject({ created: false, exercise: { id: goblet.id } });
    await expect(call(client, 'add_library_exercise', { confirmed: true, libraryId: 'Not_A_Thing' })).rejects.toThrow(/not found/);
    expect(await db.exercise.count({ where: { userId: user.id } })).toBe(4);
  });

  it('keeps sessions private to their owner and refuses writes on a read-only token', async () => {
    const owner = await seed('mcp-live-a@test.dev');
    const stranger = await seed('mcp-live-b@test.dev');
    const ownerClient = await connect(owner.user.id);
    const { session } = await call(ownerClient, 'start_session', { workoutId: owner.workout.id });

    const strangerClient = await connect(stranger.user.id);
    await expect(
      call(strangerClient, 'get_session_state', { sessionId: session!.id }),
    ).rejects.toThrow(/Session not found/);
    await expect(
      call(strangerClient, 'log_set', { sessionId: session!.id, weight: 40, reps: 6 }),
    ).rejects.toThrow(/Session not found/);
    // Another user's workout cannot be started either.
    await expect(
      call(strangerClient, 'start_session', { workoutId: owner.workout.id }),
    ).rejects.toThrow(/not found/);

    const readOnly = await connect(owner.user.id, false);
    expect((await call(readOnly, 'get_session_state')).session!.id).toBe(session!.id);
    await expect(call(readOnly, 'log_set', { weight: 40, reps: 6 })).rejects.toThrow(/read-only/);
    const exercise = await db.exercise.findFirstOrThrow({ where: { userId: owner.user.id } });
    await expect(
      call(readOnly, 'update_exercise_notes', { confirmed: true, exerciseId: exercise.id, notes: 'x' }),
    ).rejects.toThrow(/read-only/);
    await expect(call(strangerClient, 'get_exercise_guide', { exerciseId: exercise.id })).rejects.toThrow(/not found/);
    expect(await db.set.count({ where: { sessionId: session!.id } })).toBe(0);
  });

  it("announces gym loads in the trainee's unit as the app shows them", async () => {
    const { user, workout } = await seed('mcp-live-rounding@test.dev');
    // A 40 lb dumbbell saved through the gym form is stored as 18.14 kg.
    const gym = await db.gym.create({
      data: { userId: user.id, name: 'Home', dumbbellWeights: [13.61, 18.14, 22.68] },
    });
    await db.user.update({ where: { id: user.id }, data: { activeGymId: gym.id } });
    const client = await connect(user.id);
    await call(client, 'start_session', { workoutId: workout.id });

    const state = await call(client, 'log_set', { weight: 40, reps: 8, rir: 2 });
    expect(state.nextSet!.weightKg).toBeCloseTo(18.14, 2);
    expect(state.nextSet!.weight).toBe(40);
  });

  it("reports each exercise's previous session in the trainee's unit", async () => {
    const { user, workout } = await seed('mcp-live-last-time@test.dev');
    const client = await connect(user.id);

    const first = await call(client, 'start_session', { workoutId: workout.id });
    expect(first.exercises[0]!.lastTime).toBeNull();
    await call(client, 'log_set', { weight: 40, reps: 10, rir: 2 });
    await call(client, 'log_set', { weight: 40, reps: 9, rir: 1 });
    await call(client, 'finish_session', {});

    const second = await call(client, 'start_session', { workoutId: workout.id });
    expect(second.created).toBe(true);
    expect(second.exercises[0]!.lastTime).toMatchObject({
      sessionStartedAt: first.session!.startedAt,
      sets: [
        { weight: 40, reps: 10, rir: 2 },
        { weight: 40, reps: 9, rir: 1 },
      ],
    });
    // The curl was not done last time.
    expect(second.exercises[1]!.lastTime).toBeNull();
  });

  it('flags records on the last set, answers history questions and keeps set notes', async () => {
    const { user, workout } = await seed('mcp-live-history@test.dev');
    const client = await connect(user.id);

    await call(client, 'start_session', { workoutId: workout.id });
    const first = (await call(client, 'log_set', { weight: 40, reps: 10, rir: 2 })) as State & {
      lastSet: SetView & { prs: string[] };
    };
    // The very first working set is a record of both kinds.
    expect(first.lastSet.prs).toEqual(['weight', 'e1rm']);
    const second = (await call(client, 'log_set', { weight: 40, reps: 9, rir: 1 })) as State & {
      lastSet: SetView & { prs: string[] };
    };
    expect(second.lastSet.prs).toEqual([]);
    await call(client, 'finish_session', {});

    await call(client, 'start_session', { workoutId: workout.id });
    const heavier = (await call(client, 'log_set', { weight: 45, reps: 8, rir: 2 })) as State & {
      lastSet: SetView & { prs: string[] };
    };
    expect(heavier.lastSet.prs).toEqual(['weight', 'e1rm']);

    // A note added to the last set, the rest unchanged.
    const noted = await call(client, 'edit_last_set', { notes: 'Pain reported: left wrist.' });
    expect(noted.lastSet).toMatchObject({
      weight: 45,
      reps: 8,
      notes: 'Pain reported: left wrist.',
    });

    const history = (await call(client, 'get_exercise_history', {
      query: 'overhead',
    })) as unknown as {
      found: boolean;
      exercise: { name: string };
      unit: string;
      sessions: { sets: { weight: number; reps: number }[]; totalVolume: number; topSet: { weight: number; reps: number } }[];
      records: { heaviest: { weight: number; reps: number } };
      trend: { trend: string };
    };
    expect(history.found).toBe(true);
    expect(history.exercise.name).toBe('Seated dumbbell overhead press');
    expect(history.unit).toBe('lb');
    expect(history.sessions.map((s) => s.sets.map((x) => [x.weight, x.reps]))).toEqual([
      [
        [40, 10],
        [40, 9],
      ],
      [[45, 8]],
    ]);
    expect(history.sessions.map((s) => [s.totalVolume, s.topSet])).toEqual([
      [760, { weight: 40, reps: 10 }],
      [360, { weight: 45, reps: 8 }],
    ]);
    expect(history.records.heaviest).toMatchObject({ weight: 45, reps: 8 });
    expect(history.trend.trend).toBe('not_enough_data');

    // How to do it: the trainee's notes, then the built-in steps and pictures.
    const overhead = await db.exercise.findFirstOrThrow({
      where: { userId: user.id, name: 'Seated dumbbell overhead press' },
    });
    const noted2 = (await call(client, 'update_exercise_notes', {
      confirmed: true,
      exerciseId: overhead.id,
      notes: '  Ribs down, no back arch.  ',
    })) as unknown as { exercise: { notes: string }; previousNotes: string };
    expect(noted2).toMatchObject({
      exercise: { notes: 'Ribs down, no back arch.' },
      previousNotes: 'Brace, press straight up, no back arch.',
    });
    const guide = (await call(client, 'get_exercise_guide', { exerciseId: overhead.id })) as unknown as {
      exercise: { notes: string };
      guide: { instructions: string[]; primaryMuscles: string[]; frames: string[] };
    };
    expect(guide.exercise.notes).toBe('Ribs down, no back arch.');
    expect(guide.guide.instructions.length).toBeGreaterThan(0);
    expect(guide.guide.primaryMuscles).toContain('shoulders');
    expect(guide.guide.frames[0]).toMatch(/^https?:\/\/.+\/exercise-media\/free-exercise-db\/.+\/0\.jpg$/);
    const cleared = (await call(client, 'update_exercise_notes', {
      confirmed: true,
      exerciseId: overhead.id,
      notes: null,
    })) as unknown as { exercise: { notes: string | null }; previousNotes: string };
    expect(cleared).toMatchObject({ exercise: { notes: null }, previousNotes: 'Ribs down, no back arch.' });

    // Several names match "er": the one in the active program with logged
    // sets wins over the one that is only in the program.
    const ranked = (await call(client, 'get_exercise_history', { query: 'er' })) as unknown as {
      found: boolean;
      exercise: { name: string };
    };
    expect(ranked).toMatchObject({
      found: true,
      exercise: { name: 'Seated dumbbell overhead press' },
    });

    // Matches with nothing to choose between come back as candidates.
    for (const name of ['Cable fly high', 'Cable fly low']) {
      await db.exercise.create({
        data: { userId: user.id, name, muscleGroup: 'CHEST', category: 'ISOLATION' },
      });
    }
    const ambiguous = (await call(client, 'get_exercise_history', {
      query: 'cable fly',
    })) as unknown as {
      found: boolean;
      candidates: string[];
    };
    expect(ambiguous.found).toBe(false);
    expect(ambiguous.candidates.sort()).toEqual(['Cable fly high', 'Cable fly low']);
  });

  it('logs a stretch from the library as timed holds, kept out of conditioning', async () => {
    const { user, workout } = await seed('mcp-live-hold@test.dev');
    const client = await connect(user.id);
    const added = (await call(client, 'add_library_exercise', { confirmed: true, libraryId: '90_90_Hamstring' })) as unknown as {
      exercise: { id: string; category: string; defaultRestSec: number };
    };
    expect(added.exercise).toMatchObject({ category: 'MOBILITY', defaultRestSec: 15 });
    await db.programExercise.create({
      data: {
        workoutId: workout.id,
        exerciseId: added.exercise.id,
        order: 2,
        targetSets: 2,
        targetRepsMin: 1,
        targetRepsMax: 1,
        targetRIR: 0,
        restSec: 15,
        targetDurationSec: 30,
      },
    });
    await call(client, 'start_session', { workoutId: workout.id });
    await call(client, 'skip_exercise', {});
    await call(client, 'skip_exercise', {});
    type Live = {
      nextSet: { exerciseName: string; durationSec: number | null } | null;
      exercises: Array<{ targetDurationSec: number | null; target: unknown }>;
    };
    const before = (await call(client, 'get_session_state')) as unknown as Live;
    expect(before.nextSet).toMatchObject({ exerciseName: '90/90 Hamstring', durationSec: 30 });
    expect(before.exercises[0]).toMatchObject({ targetDurationSec: 30, target: null });

    // A hold is a duration: a distance said with it is not kept.
    await call(client, 'log_set', { durationSec: 30, distanceM: 5 });
    const set = await db.set.findFirstOrThrow({ where: { exerciseId: added.exercise.id } });
    expect(set).toMatchObject({ durationSec: 30, distanceM: null, reps: 1, weight: 0 });
  });

  it('shows the whole plan: records per set, targets for rows not done, skipped rows in place', async () => {
    const { user, workout } = await seed('mcp-live-plan@test.dev');
    const client = await connect(user.id);
    type Plan = {
      exercises: Array<{
        order: number;
        target: { weight: number; weightKg: number; reps: number; rir: number | null } | null;
        targetDurationSec: number | null;
        sets: Array<SetView & { prs: string[] }>;
      }>;
      lastSet: (SetView & { prs: string[] }) | null;
      skipped: Array<{ name: string; order: number; category: string; targetSets: number; targetRepsMin: number; targetRepsMax: number }>;
      nextSet: State['nextSet'];
    };
    const start = (await call(client, 'start_session', { workoutId: workout.id })) as unknown as Plan;
    // Every row not done has a target; the current one equals nextSet.
    expect(start.exercises[0]!.target).toMatchObject({ weight: start.nextSet!.weight, reps: start.nextSet!.reps });
    expect(start.exercises[1]!.target).not.toBeNull();
    expect(start.exercises.map((e) => e.order)).toEqual([0, 1]);
    expect(start.exercises[0]!.targetDurationSec).toBeNull();

    await call(client, 'log_set', { weight: 40, reps: 10, rir: 2 });
    await call(client, 'log_set', { weight: 40, reps: 11, rir: 1 });
    const done = (await call(client, 'get_session_state')) as unknown as Plan;
    // Each set's records against everything before it: the first beats both,
    // the second only the estimated 1RM.
    expect(done.exercises[0]!.sets.map((x) => x.prs)).toEqual([['weight', 'e1rm'], ['e1rm']]);
    expect(done.lastSet!.prs).toEqual(['e1rm']);
    expect(done.exercises[0]!.target).toBeNull();
    await call(client, 'finish_session', {});

    await call(client, 'start_session', { workoutId: workout.id });
    const tie = (await call(client, 'log_set', { weight: 40, reps: 11, rir: 1 })) as unknown as Plan;
    expect(tie.exercises[0]!.sets[0]!.prs).toEqual([]);
    const skipped = (await call(client, 'skip_exercise', {})) as unknown as Plan;
    expect(skipped.skipped).toEqual([
      expect.objectContaining({ name: 'Seated dumbbell overhead press', category: 'COMPOUND', targetSets: 2, targetRepsMin: 6, targetRepsMax: 10 }),
    ]);
    // The skipped row keeps its place: its order sorts before the curl's.
    expect(skipped.exercises).toHaveLength(1);
    expect(skipped.skipped[0]!.order).toBeLessThan(skipped.exercises[0]!.order);
  });

  it('refuses a strength set without weight and reps instead of inventing them', async () => {
    const { user, workout } = await seed('mcp-live-partial@test.dev');
    const client = await connect(user.id);
    await call(client, 'start_session', { workoutId: workout.id });
    await expect(call(client, 'log_set', { reps: 6 })).rejects.toThrow(/needs weight and reps/);
  });

  it('finds substitutes in the gym, swaps, skips, adds and removes, today or from now on', async () => {
    const { user, press, curl, workout } = await seed('mcp-live-plan@test.dev');
    const shoulder = (name: string, equipmentType: 'DUMBBELL' | 'MACHINE' | 'BODYWEIGHT') =>
      db.exercise.create({
        data: {
          userId: user.id,
          name,
          muscleGroup: 'SHOULDERS_FRONT',
          category: 'COMPOUND',
          equipmentType,
        },
      });
    const arnold = await shoulder('Arnold press', 'DUMBBELL');
    await shoulder('Machine shoulder press', 'MACHINE');
    const pike = await shoulder('Pike push-up', 'BODYWEIGHT');
    const gym = await db.gym.create({ data: { userId: user.id, name: 'Home' } });
    await db.gymEquipment.create({
      data: { gymId: gym.id, name: 'Dumbbells', equipmentType: 'DUMBBELL' },
    });
    const client = await connect(user.id);
    const started = await call(client, 'start_session', { workoutId: workout.id, gymId: gym.id });
    const sessionId = started.session!.id;

    // The machine is not in this gym; bodyweight always works.
    const found = (await call(client, 'find_substitutes')) as unknown as {
      for: { name: string };
      substitutes: Array<{ exerciseId: string; name: string }>;
    };
    expect(found.for.name).toBe('Seated dumbbell overhead press');
    expect(found.substitutes.map((x) => x.name).sort()).toEqual(['Arnold press', 'Pike push-up']);
    // Library stand-ins fit the gym the same way.
    const library = (found as unknown as { library: Array<{ equipmentType: string; muscleGroup: string }> }).library;
    expect(library.length).toBeGreaterThan(0);
    for (const x of library) {
      expect(x.muscleGroup).toBe('SHOULDERS_FRONT');
      expect(['DUMBBELL', 'BODYWEIGHT']).toContain(x.equipmentType);
    }

    // Just today: the session runs a copy, the program keeps the press.
    const swapped = await call(client, 'swap_exercise', { exerciseId: arnold.id, scope: 'today' });
    expect(swapped.exercises.map((e) => e.name)).toEqual(['Arnold press', 'Hammer curl']);
    const programNames = async () =>
      (
        await db.programExercise.findMany({
          where: { workoutId: workout.id },
          orderBy: { order: 'asc' },
          include: { exercise: true },
        })
      ).map((pe) => pe.exercise.name);
    expect(await programNames()).toEqual(['Seated dumbbell overhead press', 'Hammer curl']);

    // Added next, from now on: right after the current exercise today, and at
    // the end of the saved workout.
    const added = await call(client, 'add_session_exercise', {
      exerciseId: pike.id,
      next: true,
      scope: 'program',
    });
    expect(added.exercises.map((e) => e.name)).toEqual([
      'Arnold press',
      'Pike push-up',
      'Hammer curl',
    ]);
    expect(await programNames()).toEqual([
      'Seated dumbbell overhead press',
      'Hammer curl',
      'Pike push-up',
    ]);

    // Skip moves on and stays on record; it can be taken back.
    const skipped = (await call(client, 'skip_exercise')) as State & {
      skipped: Array<{ programExerciseId: string; name: string }>;
    };
    expect(skipped.exercises.map((e) => e.name)).toEqual(['Pike push-up', 'Hammer curl']);
    expect(skipped.skipped.map((x) => x.name)).toEqual(['Arnold press']);
    const back = await call(client, 'skip_exercise', { skipped: false });
    expect(back.exercises[0]!.name).toBe('Arnold press');

    // Removing needs the trainee's confirmation.
    const curlRow = back.exercises.find((e) => e.name === 'Hammer curl')!.programExerciseId;
    await expect(
      call(client, 'remove_session_exercise', { programExerciseId: curlRow, scope: 'today' }),
    ).rejects.toThrow();
    const removed = await call(client, 'remove_session_exercise', {
      confirmed: true,
      programExerciseId: curlRow,
      scope: 'today',
    });
    expect(removed.exercises.map((e) => e.name)).toEqual(['Arnold press', 'Pike push-up']);
    expect(await programNames()).toContain('Hammer curl');
    expect(curl.id).toBeTruthy();
    expect(press.id).toBeTruthy();

    // Changes need write access, and stop once the session is finished.
    const reader = await connect(user.id, false);
    await expect(call(reader, 'skip_exercise')).rejects.toThrow();
    await call(client, 'finish_session', { sessionId });
    await expect(call(client, 'skip_exercise', { sessionId })).rejects.toThrow(/finished/);
  });
});

describe('estimated starting weights', () => {
  it('estimates a never-done exercise from a similar one, apart from the target', async () => {
    const user = await db.user.create({ data: { email: 'mcp-estimate@test.dev', passwordHash: 'x', unit: 'LB' } });
    const make = (name: string, equipmentType: 'DUMBBELL' | 'BODYWEIGHT', muscleGroup: 'CHEST' | 'BACK_THICKNESS' = 'CHEST') =>
      db.exercise.create({ data: { userId: user.id, name, muscleGroup, category: 'COMPOUND', equipmentType } });
    const flat = await make('Flat dumbbell bench press', 'DUMBBELL');
    const incline = await make('Incline dumbbell press', 'DUMBBELL');
    const pushup = await make('Push-up', 'BODYWEIGHT');
    const row = await make('One-arm dumbbell row', 'DUMBBELL', 'BACK_THICKNESS');
    // History only for the flat press: 20 kg for 12, a week ago.
    const past = await db.session.create({ data: { userId: user.id, startedAt: new Date(Date.now() - 7 * 86_400_000), finishedAt: new Date(Date.now() - 7 * 86_400_000 + 3_600_000) } });
    await db.set.create({ data: { sessionId: past.id, exerciseId: flat.id, setNumber: 1, weight: 20, reps: 12, completedAt: new Date(Date.now() - 7 * 86_400_000 + 600_000) } });
    const program = await db.program.create({ data: { userId: user.id, name: 'Home', phase: 'Hypertrophy', isActive: true } });
    const targets = { targetSets: 3, targetRepsMin: 8, targetRepsMax: 12, targetRIR: 2, restSec: 90 };
    const workout = await db.workout.create({
      data: {
        programId: program.id,
        name: 'Day C',
        order: 0,
        exercises: {
          create: [
            { exerciseId: incline.id, order: 0, ...targets },
            { exerciseId: flat.id, order: 1, ...targets },
            { exerciseId: pushup.id, order: 2, ...targets },
            { exerciseId: row.id, order: 3, ...targets },
          ],
        },
      },
    });
    const client = await connect(user.id);
    const state = (await call(client, 'start_session', { workoutId: workout.id })) as unknown as {
      nextSet: { weight: number; reps: number; weightSource: string | null; estimatedWeight: number | null; estimatedWeightKg: number | null; weightBasis: string | null };
      exercises: { name: string; target: { weight: number; weightSource: string | null; estimatedWeight: number | null; weightBasis: string | null } | null }[];
    };
    // Incline, never done: no target load, an estimate from the flat press.
    // 20 x (1 + 12/30) x 0.8 / (1 + 10/30) = 16.8 kg, about 37 lb.
    expect(state.nextSet).toMatchObject({ weight: 0, reps: 10, weightSource: 'similar', estimatedWeightKg: 16.8, estimatedWeight: 37, weightBasis: 'Flat dumbbell bench press' });
    const by = (name: string) => state.exercises.find((e) => e.name === name)!.target!;
    // The flat press has its own target; push-ups have no load; the row has
    // nothing similar on the same equipment.
    expect(by('Flat dumbbell bench press')).toMatchObject({ weightSource: 'target', estimatedWeight: null, weightBasis: null });
    expect(by('Flat dumbbell bench press').weight).toBeGreaterThan(0);
    expect(by('Push-up')).toMatchObject({ weight: 0, weightSource: null, estimatedWeight: null });
    expect(by('One-arm dumbbell row')).toMatchObject({ weight: 0, weightSource: null, estimatedWeight: null });
  });
});

describe('alternatives and order for today', () => {
  it('offers exercises without the taken gear with a load to try, and moves the current one later', async () => {
    const user = await db.user.create({ data: { email: 'mcp-alternatives@test.dev', passwordHash: 'x', unit: 'LB' } });
    const make = (name: string, equipmentType: 'DUMBBELL' | 'BARBELL', muscleGroup: 'CHEST' | 'TRICEPS' | 'BACK_THICKNESS') =>
      db.exercise.create({ data: { userId: user.id, name, muscleGroup, category: 'COMPOUND', equipmentType } });
    const bench = await make('Barbell Bench Press - Medium Grip', 'BARBELL', 'CHEST');
    const row = await make('Bent Over Barbell Row', 'BARBELL', 'BACK_THICKNESS');
    const floor = await make('Dumbbell Floor Press', 'DUMBBELL', 'TRICEPS');
    // The floor press was done a week ago: 30 lb for 10.
    const at = new Date(Date.now() - 7 * 86_400_000);
    const past = await db.session.create({ data: { userId: user.id, startedAt: at, finishedAt: new Date(at.getTime() + 3_600_000) } });
    await db.set.create({ data: { sessionId: past.id, exerciseId: floor.id, setNumber: 1, weight: lbToKg(30), reps: 10, completedAt: new Date(at.getTime() + 600_000) } });
    const program = await db.program.create({ data: { userId: user.id, name: 'Home', phase: 'Base', isActive: true } });
    const targets = { targetSets: 3, targetRepsMin: 8, targetRepsMax: 12, targetRIR: 2, restSec: 90 };
    const workout = await db.workout.create({
      data: {
        programId: program.id,
        name: 'Push',
        order: 0,
        exercises: { create: [{ exerciseId: bench.id, order: 0, ...targets }, { exerciseId: row.id, order: 1, ...targets }] },
      },
    });
    const client = await connect(user.id);
    const started = await call(client, 'start_session', { workoutId: workout.id });

    const found = (await call(client, 'find_alternatives', { without: ['bench', 'barbell'] })) as unknown as {
      for: { name: string; primary: string[] };
      without: string[];
      alternatives: Array<{ exerciseId: string | null; libraryId: string | null; name: string; equipmentType: string; weightSource: string | null; estimatedWeight: number | null; weightBasis: string | null; why: string }>;
    };
    expect(found.for).toMatchObject({ name: 'Barbell Bench Press - Medium Grip', primary: ['chest'] });
    expect(found.alternatives.length).toBeGreaterThan(1);
    expect(found.alternatives[0]).toMatchObject({
      exerciseId: floor.id,
      weightSource: 'history',
      estimatedWeight: 30,
      weightBasis: 'Dumbbell Floor Press',
      why: 'works the chest, dumbbells, no bench, done before',
    });
    for (const x of found.alternatives) {
      expect(x.equipmentType).not.toBe('BARBELL');
      expect(x.name).not.toMatch(/bench|incline|decline|fly/i);
      if (x.exerciseId == null) expect(x.libraryId).toEqual(expect.any(String));
    }

    // "Do this one later": the row first, then the bench, which stays on the list.
    const rowId = started.exercises[1]!.programExerciseId;
    const benchId = started.exercises[0]!.programExerciseId;
    const later = await call(client, 'reorder_session_exercises', { programExerciseIds: [rowId, benchId] });
    expect(later.exercises.map((e) => e.name)).toEqual(['Bent Over Barbell Row', 'Barbell Bench Press - Medium Grip']);
    expect(later.nextSet!.exerciseName).toBe('Bent Over Barbell Row');

    // A started exercise stays where it is.
    await call(client, 'log_set', { weight: 95, reps: 8 });
    await expect(
      call(client, 'reorder_session_exercises', { programExerciseIds: [later.exercises[1]!.programExerciseId, later.exercises[0]!.programExerciseId] }),
    ).rejects.toThrow(/started/);
  });
});
