-- What the voice coach remembers about the lifter (lib/coach-memory.ts):
-- additive only, a new table and enum. Rollback: drop both.

-- CreateEnum
CREATE TYPE "CoachMemoryKind" AS ENUM ('INJURY', 'EXERCISE', 'PREFERENCE', 'MUSIC', 'OTHER');

-- CreateTable
CREATE TABLE "CoachMemory" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "CoachMemoryKind" NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachMemory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CoachMemory_userId_createdAt_idx" ON "CoachMemory"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "CoachMemory" ADD CONSTRAINT "CoachMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
