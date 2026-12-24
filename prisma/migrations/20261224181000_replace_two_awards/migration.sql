-- Two awards replaced on 24 December 2026. The new ones start with no nominations, in the
-- same place on the page; the old ones are hidden with theirs. Does nothing that a class rep
-- has already done in the app.
INSERT INTO "AwardCategory" ("id", "section", "title", "sortOrder")
SELECT gen_random_uuid()::text, old."section", new_award."title", old."sortOrder"
FROM (VALUES
  ('Most "Mysterious"', 'Most Valuable Person'),
  ('Most Unpredictable', 'Most Likely to Become a Professional Athlete')
) AS new_award("replaces", "title")
JOIN "AwardCategory" AS old ON old."title" = new_award."replaces"
WHERE NOT EXISTS (
  SELECT 1 FROM "AwardCategory" AS existing WHERE LOWER(existing."title") = LOWER(new_award."title")
);

UPDATE "AwardCategory" SET "isHidden" = true WHERE "title" IN ('Most "Mysterious"', 'Most Unpredictable');
