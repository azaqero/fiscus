CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"meta_json" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cache_state" (
	"tenant_id" text NOT NULL,
	"key" text NOT NULL,
	"value_json" text,
	"slot" integer,
	"last_synced_at" timestamp with time zone NOT NULL,
	"ttl_ms" integer,
	CONSTRAINT "cache_state_tenant_id_key_pk" PRIMARY KEY("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "chain_events" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"tx_hash" text NOT NULL,
	"output_index" integer NOT NULL,
	"kind" text NOT NULL,
	"address" text,
	"category" text,
	"amount" text NOT NULL,
	"asset_unit" text NOT NULL,
	"slot" integer,
	"block_time" timestamp with time zone,
	"source" text DEFAULT 'chain' NOT NULL,
	"last_synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "directory_addresses" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"person_id" text NOT NULL,
	"address" text NOT NULL,
	"network" text,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "directory_people" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"entity" text,
	"department" text,
	"role_hint" text,
	"created_by" text,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operators" (
	"id" text PRIMARY KEY NOT NULL,
	"wallet_key_hash" text NOT NULL,
	"role" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "operators_wallet_key_hash_unique" UNIQUE("wallet_key_hash")
);
--> statement-breakpoint
CREATE TABLE "role_assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"subject_key_hash" text NOT NULL,
	"role" text NOT NULL,
	"granted_by" text NOT NULL,
	"granted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"network" text NOT NULL,
	"owner_key_hash" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"deployment_path" text,
	"created_at" timestamp with time zone NOT NULL,
	"status_actor" text,
	"status_at" timestamp with time zone,
	"closed_on_chain_at" timestamp with time zone,
	CONSTRAINT "tenants_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "directory_addresses" ADD CONSTRAINT "directory_addresses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_addresses" ADD CONSTRAINT "directory_addresses_person_id_directory_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "directory_people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_people" ADD CONSTRAINT "directory_people_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_assignments" ADD CONSTRAINT "role_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_log_tenant" ON "audit_log" USING btree ("tenant_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "chain_events_tenant_tx_out" ON "chain_events" USING btree ("tenant_id","tx_hash","output_index");--> statement-breakpoint
CREATE INDEX "idx_chain_events_tenant" ON "chain_events" USING btree ("tenant_id","slot");--> statement-breakpoint
CREATE UNIQUE INDEX "directory_addresses_tenant_address" ON "directory_addresses" USING btree ("tenant_id","address");--> statement-breakpoint
CREATE INDEX "idx_directory_people_tenant" ON "directory_people" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "role_assignments_tenant_subject_role" ON "role_assignments" USING btree ("tenant_id","subject_key_hash","role");--> statement-breakpoint
CREATE INDEX "idx_role_assignments_subject" ON "role_assignments" USING btree ("tenant_id","subject_key_hash");