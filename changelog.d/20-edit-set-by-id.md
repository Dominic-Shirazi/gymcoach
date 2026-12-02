---
section: Added
---
MCP `edit_last_set` takes an optional `setId` (from `get_session_state`
`exercises[].sets[].setId`) to correct an earlier set of the session, as in
"set 2 was 30 for 8"; a set from another session is refused (#20).
