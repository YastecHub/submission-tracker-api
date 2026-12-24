-- Class awards: nominate, shortlist, vote, reveal. Nominations and votes carry a scrambled
-- key instead of the student, so the tables don't show who chose whom.
CREATE TABLE "AwardSettings" (
    "id" TEXT NOT NULL,
    "nominationsOpenedAt" TIMESTAMP(3),
    "nominationsCloseAt" TIMESTAMP(3) NOT NULL,
    "votingOpensAt" TIMESTAMP(3) NOT NULL,
    "votingClosesAt" TIMESTAMP(3) NOT NULL,
    "finalistsApprovedAt" TIMESTAMP(3),
    "votingNotifiedAt" TIMESTAMP(3),

    CONSTRAINT "AwardSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AwardCategory" (
    "id" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "finalistsChosen" BOOLEAN NOT NULL DEFAULT false,
    "revealedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AwardCategory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AwardNomination" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "voterKey" TEXT NOT NULL,
    "nomineeId" TEXT NOT NULL,

    CONSTRAINT "AwardNomination_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AwardExclusion" (
    "categoryId" TEXT NOT NULL,
    "nomineeId" TEXT NOT NULL,
    "optedOut" BOOLEAN NOT NULL DEFAULT false,
    "hidden" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AwardExclusion_pkey" PRIMARY KEY ("categoryId","nomineeId")
);

CREATE TABLE "AwardFinalist" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "nomineeId" TEXT NOT NULL,

    CONSTRAINT "AwardFinalist_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AwardVote" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "voterKey" TEXT NOT NULL,
    "finalistId" TEXT NOT NULL,

    CONSTRAINT "AwardVote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AwardSuggestion" (
    "id" TEXT NOT NULL,
    "voterKey" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AwardSuggestion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AwardNomination_categoryId_voterKey_key" ON "AwardNomination"("categoryId", "voterKey");
CREATE INDEX "AwardNomination_categoryId_nomineeId_idx" ON "AwardNomination"("categoryId", "nomineeId");
CREATE INDEX "AwardNomination_voterKey_idx" ON "AwardNomination"("voterKey");
CREATE UNIQUE INDEX "AwardFinalist_categoryId_nomineeId_key" ON "AwardFinalist"("categoryId", "nomineeId");
CREATE UNIQUE INDEX "AwardVote_categoryId_voterKey_key" ON "AwardVote"("categoryId", "voterKey");
CREATE INDEX "AwardVote_finalistId_idx" ON "AwardVote"("finalistId");
CREATE INDEX "AwardVote_voterKey_idx" ON "AwardVote"("voterKey");
CREATE INDEX "AwardSuggestion_voterKey_idx" ON "AwardSuggestion"("voterKey");

ALTER TABLE "AwardNomination" ADD CONSTRAINT "AwardNomination_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AwardCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardNomination" ADD CONSTRAINT "AwardNomination_nomineeId_fkey" FOREIGN KEY ("nomineeId") REFERENCES "StudentRoster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardExclusion" ADD CONSTRAINT "AwardExclusion_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AwardCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardExclusion" ADD CONSTRAINT "AwardExclusion_nomineeId_fkey" FOREIGN KEY ("nomineeId") REFERENCES "StudentRoster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardFinalist" ADD CONSTRAINT "AwardFinalist_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AwardCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardFinalist" ADD CONSTRAINT "AwardFinalist_nomineeId_fkey" FOREIGN KEY ("nomineeId") REFERENCES "StudentRoster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardVote" ADD CONSTRAINT "AwardVote_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AwardCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AwardVote" ADD CONSTRAINT "AwardVote_finalistId_fkey" FOREIGN KEY ("finalistId") REFERENCES "AwardFinalist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2026 awards (times are UTC; Lagos is one hour ahead). Nominations close 12 noon on
-- 25 December; voting runs all day on 26 December. A class rep opens nominations in the app.
INSERT INTO "AwardSettings" ("id", "nominationsCloseAt", "votingOpensAt", "votingClosesAt")
VALUES ('current', '2026-12-25 11:00:00', '2026-12-25 23:00:00', '2026-12-26 23:00:00');

INSERT INTO "AwardCategory" ("id", "section", "title", "sortOrder") VALUES
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Well-Dressed Male', 0),
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Well-Dressed Female', 1),
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Fashionable Male', 2),
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Fashionable Female', 3),
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Physically Attractive Male', 4),
  (gen_random_uuid()::text, 'Fashion, Looks & Style', 'Most Physically Attractive Female', 5),
  (gen_random_uuid()::text, 'Social & Personality', 'Most Sociable & Most Popular Male', 6),
  (gen_random_uuid()::text, 'Social & Personality', 'Most Sociable & Most Popular Female', 7),
  (gen_random_uuid()::text, 'Social & Personality', 'Funniest Person in Class', 8),
  (gen_random_uuid()::text, 'Social & Personality', 'Most Approachable', 9),
  (gen_random_uuid()::text, 'Class Personalities', 'Most Dramatic', 10),
  (gen_random_uuid()::text, 'Class Personalities', 'Most "Mysterious"', 11),
  (gen_random_uuid()::text, 'Class Personalities', 'Most Unpredictable', 12),
  (gen_random_uuid()::text, 'Class Personalities', 'Most Likely to Have an Answer for Everything', 13),
  (gen_random_uuid()::text, 'Class Personalities', 'Most Likely to Say "I''m Not Reading" and Still Pass', 14),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Become a Celebrity', 15),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Be Famous in the Pharmacy World', 16),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Know Everybody''s Gist', 17),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Become a Lecturer', 18),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Get Married First', 19),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Travel Around the World', 20),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Sly You', 21),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Become PANS President Someday', 22),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Disappear After Graduation and Return Successful', 23),
  (gen_random_uuid()::text, 'Most Likely To...', 'Most Likely to Become a Politician', 24),
  (gen_random_uuid()::text, 'Pharmacy & Academics', 'Most Likely to Become a Renowned Pharmacist', 25),
  (gen_random_uuid()::text, 'Pharmacy & Academics', 'Most Likely to Be the BGS', 26),
  (gen_random_uuid()::text, 'Pharmacy & Academics', 'Most Likely to Have It Out With a Lecturer', 27),
  (gen_random_uuid()::text, 'Pharmacy & Academics', 'Most Likely to Become a Pharmaceutical Entrepreneur', 28),
  (gen_random_uuid()::text, 'Special Recognition', 'Most Supportive Coursemate', 29),
  (gen_random_uuid()::text, 'Special Recognition', 'Most Involved and Influential DE Student (Male)', 30),
  (gen_random_uuid()::text, 'Special Recognition', 'Most Involved and Influential DE Student (Female)', 31),
  (gen_random_uuid()::text, 'Special Recognition', 'Most Dependable', 32),
  (gen_random_uuid()::text, 'Special Recognition', 'Most Outstanding Personality', 33),
  (gen_random_uuid()::text, 'Special Recognition', 'Class Ghost', 34);
