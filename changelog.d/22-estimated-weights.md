---
section: Added
---
`get_session_state` estimates a starting load for an exercise never done
before (target load 0): 80% of the best estimated 1RM of the most recently
trained exercise of the same muscle group on the same equipment, at the row's
reps, rounded down to the gym's loads. It comes in separate fields
(`weightSource` "target" | "similar" | null, `estimatedWeight`,
`estimatedWeightKg`, `weightBasis`), so the target weight stays the coach's own
(#22).
