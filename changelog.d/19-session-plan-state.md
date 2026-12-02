---
section: Added
---
`get_session_state` now carries what a whole-workout view needs: every set
done this session lists the records it beat (`prs`, the same rule as
`lastSet.prs`, now computed for all sets from one query), each exercise not
yet complete has the coach's `target` for its next set, each row has its
`order` and `targetDurationSec`, and skipped rows keep their targets and
`order` so they can be shown in place (#19).
