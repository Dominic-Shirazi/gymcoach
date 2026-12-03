import { z } from 'zod';
import { CoachMemoryKind } from '@/lib/prisma-client';

// One remembered line: short enough to load into every voice coach turn.
export const COACH_MEMORY_TEXT_MAX = 200;
// Lines kept per user. The coach page shows them all; a full list refuses a
// new line until one is forgotten, so nothing is dropped silently.
export const COACH_MEMORY_MAX = 50;

const text = z
  .string()
  .trim()
  .min(1, 'Say what to remember')
  .max(COACH_MEMORY_TEXT_MAX, `Keep it under ${COACH_MEMORY_TEXT_MAX} characters`);

export const coachMemoryCreateSchema = z.object({
  kind: z.nativeEnum(CoachMemoryKind),
  text,
});

export const coachMemoryUpdateSchema = z
  .object({ kind: z.nativeEnum(CoachMemoryKind).optional(), text: text.optional() })
  .refine((v) => v.kind !== undefined || v.text !== undefined, 'Nothing to change');

export type CoachMemoryCreate = z.infer<typeof coachMemoryCreateSchema>;
export type CoachMemoryUpdate = z.infer<typeof coachMemoryUpdateSchema>;
