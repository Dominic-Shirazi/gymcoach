# GymCoach MCP and ChatGPT

GymCoach exposes a Streamable HTTP MCP endpoint at `/mcp`. It lets external AI
agents read the trainee context and, with an explicitly write-enabled token,
change saved data: create or edit training programs, maintain the gym
inventory (free weights, equipment and its images), backfill the equipment
recorded on past workout sets, and update the current bodyweight.

## Connect ChatGPT

1. Sign in to GymCoach and open **Settings -> ChatGPT and MCP**.
2. Create a connection. Leave write access ("Allow changes to saved data")
   enabled only when ChatGPT should be allowed to change saved programs, the
   gym inventory, workout history data and the current bodyweight.
3. Copy the connector URL immediately. Its secret token is shown only once.
4. In ChatGPT Developer Mode, create a custom connector and paste the URL.
5. Select **No authentication**. The private query token in the URL is the
   authentication credential for this personal deployment.

The public URL must use HTTPS. A local or LAN URL is not suitable for ChatGPT.

## Security model

- Raw tokens are never stored; PostgreSQL contains only their SHA-256 hashes.
- Tokens belong to one GymCoach user and can be revoked from Settings.
- Read-only tokens cannot call any write tool. A write-enabled token can call
  every write tool listed below - program changes, gym inventory changes,
  workout history changes and profile updates alike; there is no narrower
  scope.
- Every write tool requires an explicit `confirmed: true` argument and is
  annotated as changing saved data.
- Each token may make at most 60 write calls per minute (all write tools
  together; reads are not limited). A call past the limit returns a tool error
  with the seconds to wait. The limiter is in memory, per server process.
- `/mcp` refuses a request body larger than 8 MiB with `413`, counted on the
  bytes received, before the request is parsed.
- The agent never receives direct database, filesystem or shell access.
- The connector URL carries the token as a query string, so treat the URL
  itself as a secret: query strings routinely end up in reverse-proxy and
  access logs and in browser history. Disable or scrub query-string logging
  on any proxy in front of GymCoach, and prefer the `Authorization: Bearer`
  or `X-GymCoach-Token` header (both are supported) for MCP clients that can
  send headers.

For a shared or publicly distributed ChatGPT app, replace personal query-token
authentication with OAuth before submission.

## MCP capabilities

Resources:

- `gymcoach://instructions/agent`

Prompts:

- `build-training-program`

Read tools:

- `get_mcp_capability_index` (exact tool names grouped by task, for clients that
  cannot list tools; also says whether the connection has write access)
- `get_training_context`
- `list_exercises`
- `get_exercise_guide` (how to do one exercise: the trainee's notes, and for
  exercises in the built-in picture set the free-exercise-db steps, primary and
  secondary muscles and two picture frames; `approximate` marks a close variant)
- `search_exercise_library` (about 870 free-exercise-db exercises, stretches as MOBILITY holds, the trainee can
  add: filter by name, muscle group, category, equipment type or the dataset's
  equipment tag such as `kettlebells` or `bands`; `fitsActiveGym` keeps what the
  active gym's equipment allows; `inCatalog` gives the exerciseId when already added)
- `list_gyms`
- `get_gym_inventory` (shared free weights and physical equipment; per-exercise
  coverage only with `includeExerciseCoverage: true`; each item's
  `effectiveCapabilities` are the bench angles and pull-up bar suggestions go by)
- `get_gym_equipment_image`
- `list_programs`
- `get_program`
- `preview_historical_equipment_backfill` (finished-session sets that have no
  equipment assignment, with candidate equipment)
- `list_historical_equipment_backfills` (audit trail of applied backfills, to
  find the audit ID for an undo)
- `list_workouts` (the active program's workouts with an estimated length and
  when each was last done, the unfinished session, and the workout to offer
  today; pass `timeZone` so a day scheduled for a weekday counts)
- `get_session_state` (the unfinished or given workout session: per exercise the
  targets, form cue, sets done (each with the records it beat, `prs`) and
  completion, its place in the workout (`order`), the hold or cardio length
  (`targetDurationSec`) and, while it is not complete, the coach's target for
  its next set (`target`); the current exercise; the next set's weight in kg
  and in the trainee's unit, reps, RIR and `toFailure`; the last set with its
  `prs`; the rest countdown; and the rows skipped today with their targets and
  `order`). The next set and each `target` carry `weightSource`: `target` for
  the coach's own load, `similar` when there is none and `estimatedWeight` (and
  `estimatedWeightKg`) is a load to try, estimated from `weightBasis`, the most
  recently trained exercise of the same muscle group on the same equipment, or
  null when there is no load (bodyweight, timed, nothing to go on). An estimate
  is never the target: say it as "try about".
- `get_exercise_history` (one exercise, found by ID or by part of its name:
  recent sessions in the trainee's unit with each one's total volume and top
  set, the all-time heaviest set and best
  estimated 1RM, and the trend of that estimate; an ambiguous name returns the
  candidates)
- `find_substitutes` (exercises that can replace the current one today: same
  muscle group, not already on the list, doable with the session gym's
  equipment, where kettlebell, band and ball exercises need an item that names
  that gear and incline, decline, bench, pull-up and hanging exercises need an
  item with that capability; same category, favourites and recently done first; `library` adds
  library exercises that fit the same way, to add with `add_library_exercise`)
- `find_alternatives` (for "the bench is taken": exercises from the catalog
  and the library ranked by shared primary and secondary muscles, then the
  trainee's history; `without` leaves out equipment not free right now
  (`bench`, `barbell`, `dumbbell`, `cable`, `machine`); each has a load to try,
  `weightSource` `history` or `similar`, and `exerciseId` null for a library
  exercise to add first)

Write tools:

- `update_exercise_notes` (replaces one exercise's notes, such as what to focus
  on; returns the previous notes)
- `add_library_exercise` (copies one library exercise into the catalog and returns
  its exerciseId; returns the existing one when the trainee already has it)
- `update_gym_free_weights` (replaces the supplied lists; returns the previous ones)
- `upsert_gym_equipment` (overwrites an existing item's fields and exercise links;
  returns the previous values of the item and its exercise links only, not the
  per-exercise gym configuration it also rewrites; `capabilities` lists what the
  item allows beyond its type: `BENCH_FLAT`, `BENCH_INCLINE`, `BENCH_DECLINE`,
  `PULL_UP_BAR`, and while none are saved they are read from the name and
  description)
- `set_gym_equipment_image` (uploaded JPEG/PNG/WebP bytes or clear; external image
  URLs are not accepted through MCP)
- `create_program`
- `update_program_metadata`
- `add_workout` (append a session, cardio included, to an existing program)
- `add_program_exercise`
- `update_program_exercise`
- `remove_program_exercise`
- `activate_program`
- `update_user_properties` (sets the current bodyweight in kg; the value is
  appended to the bodyweight history and mirrors the profile value the rest of
  the app reads, and the result includes the previous value)
- `apply_historical_equipment_backfill` (assign one confirmed equipment item to
  up to 500 past sets that have none; never overwrites an existing assignment)
- `undo_historical_equipment_backfill` (revert one audited backfill, only while
  every affected set still matches what was applied)
- `start_session` (start a session on a program workout, or resume the
  unfinished one; answers with the session state)
- `log_set` (a reported set on the current exercise: weight in the trainee's
  unit and reps, or a cardio duration)
- `log_set_from_text` (parses the trainee's words with the app's set parser and
  logs the set; the words are kept as the set note)
- `edit_last_set` (correct weight, reps, RIR or note of the most recent set, or of an
  earlier set of the session given by `setId`)
- `delete_last_set` (needs `confirmed: true`)
- `swap_exercise`, `add_session_exercise` (optionally right after the current
  exercise), `update_session_exercise` (sets, rep range, RIR or rest of a row,
  as in "drop a set") and `remove_session_exercise` (needs `confirmed: true`) take a
  `scope`: `today` changes only this session, which then runs its own copy of
  the workout; `program` changes the saved workout too. Ask the trainee "just
  today, or from now on?" first.
- `skip_exercise` (this session only; the skip stays on record and
  `skipped: false` takes it back)
- `reorder_session_exercises` (this session only: the rows sent move to the
  front of the exercises not started yet, in that order; done, started and
  skipped ones stay put. "Do this one later" sends the others, then it)
- `finish_session` (optional session notes; a late finish is dated at the last
  set)
- `remember` and `forget` (what the coach keeps between workouts: one short
  line per fact, kind `INJURY`, `EXERCISE`, `PREFERENCE`, `MUSIC` or `OTHER`;
  read it back with `list_coach_memory`). The trainee sees and edits the same
  list on the Coach page.

The live-session tools write through the same service as the app's session
screens, so a voice coach and the app always agree on set numbers, goals and
finish times.

## Health check

`GET /mcp/health` returns `401` without a token and `200` for an active token.
