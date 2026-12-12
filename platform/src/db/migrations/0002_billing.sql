CREATE TABLE "plans" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"monthly_usd_cents" integer DEFAULT 0 NOT NULL,
	"bps" integer DEFAULT 0 NOT NULL,
	"volume_threshold_usd_cents" integer DEFAULT 0 NOT NULL,
	"custom" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"pending_plan_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_periods" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"volume_lovelace" text DEFAULT '0' NOT NULL,
	"volume_usd_cents" integer DEFAULT 0 NOT NULL,
	"commission_usd_cents" integer DEFAULT 0 NOT NULL,
	"monthly_usd_cents" integer DEFAULT 0 NOT NULL,
	"total_usd_cents" integer DEFAULT 0 NOT NULL,
	"twap_usd_per_ada" text,
	"rate_source" text,
	"event_count" integer DEFAULT 0 NOT NULL,
	"other_asset_units" text,
	"undated_events" integer DEFAULT 0 NOT NULL,
	"snapshot_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"subtotal_usd_cents" integer DEFAULT 0 NOT NULL,
	"commission_usd_cents" integer DEFAULT 0 NOT NULL,
	"total_usd_cents" integer DEFAULT 0 NOT NULL,
	"asset" text DEFAULT 'USDM' NOT NULL,
	"status" text DEFAULT 'issued' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"tx_hash" text
);
--> statement-breakpoint
CREATE TABLE "invoice_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"tx_hash" text NOT NULL,
	"output_index" integer NOT NULL,
	"amount" text NOT NULL,
	"asset_unit" text NOT NULL,
	"verified_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usage_periods" ADD CONSTRAINT "usage_periods_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_subscriptions_tenant" ON "subscriptions" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "usage_periods_tenant_period" ON "usage_periods" USING btree ("tenant_id","period_start");
--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_period" ON "invoices" USING btree ("tenant_id","period_start");
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payments_invoice_tx_out" ON "invoice_payments" USING btree ("invoice_id","tx_hash","output_index");
