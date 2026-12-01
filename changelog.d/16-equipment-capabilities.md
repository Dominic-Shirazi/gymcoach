---
section: Added
---
Gym equipment capabilities: `GymEquipment.capabilities` (`BENCH_FLAT`,
`BENCH_INCLINE`, `BENCH_DECLINE`, `PULL_UP_BAR`; additive migration, default
empty) says what an item allows beyond its type. Suggestions read what an
exercise needs from its name (a decline press needs a declining bench, a
pull-up or hanging raise a bar; incline and decline push-ups need neither) and
offer it only when an item allows it. While an item has none saved they are
read from its name and description ("Adjustable bench" sets flat and incline; a
clause with no or without is skipped, so "No pull-up bar" adds nothing).
Settable through the gym equipment API and `upsert_gym_equipment`; shown as
`effectiveCapabilities` in `get_gym_inventory`; backups carry them (version 16)
(#16).
