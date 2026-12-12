-- P5: per-invoice receive address (derived from the billing mnemonic) and the
-- ADA equivalent expected at the period TWAP, so on-chain payments can be
-- verified against the invoice.
ALTER TABLE "invoices" ADD COLUMN "payment_address" text;
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_index" integer;
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "expected_lovelace" text;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "invoice_address_seq" START WITH 1;
