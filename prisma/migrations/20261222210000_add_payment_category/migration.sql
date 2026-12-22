-- Every payment belongs to a category of class money. Payments so far were all recorded in
-- the ledger as "Dues", so they start there and can be moved by editing the payment.
ALTER TABLE "PaymentEvent" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'Dues';
