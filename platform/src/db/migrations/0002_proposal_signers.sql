ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "signers_json" text DEFAULT '[]' NOT NULL;
