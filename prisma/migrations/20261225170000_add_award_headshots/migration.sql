-- Headshots for the class awards. Without one, the app shows a cartoon avatar.
ALTER TABLE "StudentRoster" ADD COLUMN "awardPhotoUrl" TEXT;
ALTER TABLE "StudentRoster" ADD COLUMN "awardPhotoId" TEXT;
