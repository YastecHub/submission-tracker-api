-- Class money is now kept per payment: money taken out says which payment it came from.
ALTER TABLE "Transaction" ADD COLUMN "paymentEventId" TEXT;

CREATE INDEX "Transaction_paymentEventId_idx" ON "Transaction"("paymentEventId");

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_paymentEventId_fkey"
  FOREIGN KEY ("paymentEventId") REFERENCES "PaymentEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Entries recorded while money was kept in typed categories (from 22 December 2026): when the
-- chosen category had exactly one payment, that payment is where the money was. Anything else
-- is left for a class rep to link.
UPDATE "Transaction" AS entry
SET "paymentEventId" = only_payment."id"
FROM (
  SELECT LOWER("category") AS "category", MIN("id") AS "id"
  FROM "PaymentEvent"
  GROUP BY LOWER("category")
  HAVING COUNT(*) = 1
) AS only_payment
WHERE entry."receiptId" IS NULL
  AND entry."createdAt" >= TIMESTAMP '2026-12-22 20:00:00'
  AND LOWER(entry."category") = only_payment."category";
