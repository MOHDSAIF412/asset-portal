CREATE TYPE "public"."disposal_method" AS ENUM('sale', 'scrap_recycle', 'donation', 'return_to_supplier', 'trade_in', 'write_off', 'transfer');--> statement-breakpoint
CREATE TYPE "public"."disposal_reason" AS ENUM('end_of_life', 'beyond_economic_repair', 'damaged', 'obsolete', 'replaced', 'surplus', 'lost_or_stolen', 'regulatory');--> statement-breakpoint
CREATE TYPE "public"."disposal_status" AS ENUM('requested', 'approved', 'rejected', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."financial_entry_type" AS ENUM('capital_improvement', 'external_repair', 'maintenance_contract', 'insurance', 'energy', 'other_cost', 'disposal_cost', 'disposal_proceeds');--> statement-breakpoint
CREATE TYPE "public"."replacement_priority" AS ENUM('urgent', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."replacement_status" AS ENUM('proposed', 'approved', 'ordered', 'deferred', 'completed', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."document_kind" ADD VALUE 'disposal_certificate';--> statement-breakpoint
CREATE TABLE "asset_disposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"status" "disposal_status" DEFAULT 'requested' NOT NULL,
	"reason" "disposal_reason" NOT NULL,
	"method" "disposal_method" NOT NULL,
	"justification" text NOT NULL,
	"proposed_date" date,
	"estimated_proceeds" numeric(14, 2),
	"estimated_cost" numeric(14, 2),
	"environmental_notes" text,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_notes" text,
	"disposed_on" date,
	"disposed_to" text,
	"actual_proceeds" numeric(14, 2),
	"actual_cost" numeric(14, 2),
	"certificate_ref" varchar(120),
	"completed_by" uuid,
	"cancelled_reason" text,
	"currency" varchar(3) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "disp_money_positive" CHECK (coalesce("asset_disposals"."estimated_proceeds",0) >= 0 AND coalesce("asset_disposals"."estimated_cost",0) >= 0 AND coalesce("asset_disposals"."actual_proceeds",0) >= 0 AND coalesce("asset_disposals"."actual_cost",0) >= 0),
	CONSTRAINT "disp_decided" CHECK ("asset_disposals"."status" NOT IN ('approved','rejected','completed') OR "asset_disposals"."decided_at" IS NOT NULL),
	CONSTRAINT "disp_completed" CHECK ("asset_disposals"."status" <> 'completed' OR ("asset_disposals"."disposed_on" IS NOT NULL AND "asset_disposals"."completed_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "financial_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"entry_type" "financial_entry_type" NOT NULL,
	"entry_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"description" text NOT NULL,
	"reference" varchar(80),
	"supplier" text,
	"disposal_id" uuid,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "fin_amount_positive" CHECK ("financial_entries"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "replacement_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"status" "replacement_status" DEFAULT 'proposed' NOT NULL,
	"priority" "replacement_priority" DEFAULT 'medium' NOT NULL,
	"planned_year" integer NOT NULL,
	"estimated_cost" numeric(14, 2) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"justification" text NOT NULL,
	"proposed_spec" text,
	"budget_ref" varchar(80),
	"proposed_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approval_notes" text,
	"status_reason" text,
	"completed_on" date,
	"actual_cost" numeric(14, 2),
	"replacement_asset_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rp_cost_positive" CHECK ("replacement_plans"."estimated_cost" >= 0 AND coalesce("replacement_plans"."actual_cost", 0) >= 0),
	CONSTRAINT "rp_year_sane" CHECK ("replacement_plans"."planned_year" BETWEEN 2000 AND 2100),
	CONSTRAINT "rp_completed" CHECK ("replacement_plans"."status" <> 'completed' OR "replacement_plans"."completed_on" IS NOT NULL),
	CONSTRAINT "rp_approved" CHECK ("replacement_plans"."status" NOT IN ('approved','ordered','completed') OR "replacement_plans"."approved_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "disposal_id" uuid;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "financial_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_disposals" ADD CONSTRAINT "asset_disposals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_disposals" ADD CONSTRAINT "asset_disposals_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_disposals" ADD CONSTRAINT "asset_disposals_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_disposals" ADD CONSTRAINT "asset_disposals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_disposals" ADD CONSTRAINT "asset_disposals_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_disposal_id_asset_disposals_id_fk" FOREIGN KEY ("disposal_id") REFERENCES "public"."asset_disposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacement_plans" ADD CONSTRAINT "replacement_plans_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacement_plans" ADD CONSTRAINT "replacement_plans_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacement_plans" ADD CONSTRAINT "replacement_plans_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacement_plans" ADD CONSTRAINT "replacement_plans_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacement_plans" ADD CONSTRAINT "replacement_plans_replacement_asset_id_assets_id_fk" FOREIGN KEY ("replacement_asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "disposal_one_open_uq" ON "asset_disposals" USING btree ("asset_id") WHERE "asset_disposals"."status" IN ('requested','approved');--> statement-breakpoint
CREATE INDEX "asset_disposals_status_idx" ON "asset_disposals" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "financial_entries_asset_idx" ON "financial_entries" USING btree ("asset_id","entry_date");--> statement-breakpoint
CREATE UNIQUE INDEX "replacement_one_open_uq" ON "replacement_plans" USING btree ("asset_id") WHERE "replacement_plans"."status" IN ('proposed','approved','ordered','deferred');--> statement-breakpoint
CREATE INDEX "replacement_plans_year_idx" ON "replacement_plans" USING btree ("org_id","planned_year");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_disposal_id_asset_disposals_id_fk" FOREIGN KEY ("disposal_id") REFERENCES "public"."asset_disposals"("id") ON DELETE no action ON UPDATE no action;