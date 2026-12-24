-- Some awards are only for male, female or Direct Entry (DE) students.
ALTER TABLE "StudentRoster" ADD COLUMN "gender" TEXT,
ADD COLUMN "isDirectEntry" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "AwardCategory" ADD COLUMN "forGender" TEXT,
ADD COLUMN "directEntryOnly" BOOLEAN NOT NULL DEFAULT false;

-- The 2026 DE students: their matric numbers start with 2611, some still have a JAMB number,
-- and one has 252501525.
UPDATE "StudentRoster" SET "isDirectEntry" = true
WHERE "matricNumber" LIKE '2611%' OR "matricNumber" ~ '^20[0-9]{10}[A-Z]{2,3}$' OR "matricNumber" = '252501525';

-- Awards that say who they are for in their title.
UPDATE "AwardCategory" SET "forGender" = 'female' WHERE "title" ~* '\mfemale\M';
UPDATE "AwardCategory" SET "forGender" = 'male' WHERE "title" ~* '\mmale\M' AND "forGender" IS NULL;
UPDATE "AwardCategory" SET "directEntryOnly" = true WHERE "title" ~* '\mDE student\M';
