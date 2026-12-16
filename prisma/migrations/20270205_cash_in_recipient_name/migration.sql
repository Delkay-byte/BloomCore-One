-- Cash In recipient name.
--
-- Additive only. The column is nullable, so every historical transaction keeps
-- its exact stored values and historical Cash In rows stay NULL. No name is
-- back-filled, guessed or fabricated. Cash Out and Airtime rows keep NULL.

-- AlterTable
ALTER TABLE "MomoTransaction" ADD COLUMN "recipientName" TEXT;
