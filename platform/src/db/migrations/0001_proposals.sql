CREATE TABLE IF NOT EXISTS "proposals" (
  "id" text PRIMARY KEY NOT NULL,
  "tenant_id" text NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "description" text NOT NULL,
  "unsigned_tx" text NOT NULL,
  "tx_hash" text NOT NULL,
  "required" integer NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "submitted_tx" text,
  "submitted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proposals_tenant_tx" ON "proposals" ("tenant_id","tx_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_proposals_tenant" ON "proposals" ("tenant_id","status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proposal_signatures" (
  "id" text PRIMARY KEY NOT NULL,
  "proposal_id" text NOT NULL REFERENCES "proposals"("id") ON DELETE CASCADE,
  "key_hash" text NOT NULL,
  "signed_tx" text NOT NULL,
  "signed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proposal_signatures_key" ON "proposal_signatures" ("proposal_id","key_hash");
