---
section: Added
---
Timed holds: a new exercise category, MOBILITY, for stretches and other holds
(additive enum value). A set is one hold, stored like a cardio set
(`durationSec`, reps 1, weight 0) without a distance, so tonnage, e1RM,
records and weekly strength sets leave it out as they do cardio, and the
conditioning stats, the progress card and the TCX export leave it out too.
The set logger asks only for the duration; the program editor prescribes sets
and a hold in seconds (5 to 600; new strings in all locales). The exercise
library now ships the 123 free-exercise-db stretches as MOBILITY with a
15 s rest (about 870 exercises). `log_set` takes `durationSec` for a hold and
drops a distance (#17).
