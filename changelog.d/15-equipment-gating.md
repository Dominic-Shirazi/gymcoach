---
section: Changed
---
One equipment rule for every suggestion (lib/equipment-fit): `find_substitutes`
now holds catalog exercises to the same test as library ones, so a kettlebell,
band or ball exercise saved as OTHER is suggested only when a gym item names
that gear, not because the gym has any OTHER item such as a bench. Gear the
rule cannot name (a sled, a tire) fits when an item name shares a word with the
exercise. A gym with no equipment listed still allows everything, bodyweight
always fits, and pickers the trainee opens are never filtered (#15).
