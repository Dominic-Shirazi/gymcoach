-- What a gym equipment item allows beyond its type (bench angles, a pull-up
-- bar): additive only. The array defaults to empty, which means "read it from
-- the item's name and description", so existing rows keep their behaviour.
-- Rollback: ALTER TABLE "GymEquipment" DROP COLUMN "capabilities"; DROP TYPE "EquipmentCapability";

-- CreateEnum
CREATE TYPE "EquipmentCapability" AS ENUM ('BENCH_FLAT', 'BENCH_INCLINE', 'BENCH_DECLINE', 'PULL_UP_BAR');

-- AlterTable
ALTER TABLE "GymEquipment" ADD COLUMN "capabilities" "EquipmentCapability"[] NOT NULL DEFAULT ARRAY[]::"EquipmentCapability"[];
