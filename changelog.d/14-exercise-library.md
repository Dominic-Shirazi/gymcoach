---
section: Added
---
Exercise library: about 750 free-exercise-db exercises (public domain;
stretches left out) in data/exercise-library.json, written by
scripts/sync-exercise-library.ts. MCP `search_exercise_library` browses it and
`add_library_exercise` copies one into the trainee's catalog only when picked,
so catalogs stay short and existing exercises are untouched. `find_substitutes`
also returns `library` stand-ins the session gym can do; kettlebell, band and
ball exercises (equipment type OTHER) count only when a gym item names that
gear. Added exercises get their steps, muscles and pictures in
`get_exercise_guide`; pictures not already vendored are fetched from the pinned
commit on first view and cached on disk (`EXERCISE_LIBRARY_CACHE_DIR`). No
database change (#14).
