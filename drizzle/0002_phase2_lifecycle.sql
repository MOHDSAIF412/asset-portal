CREATE TYPE "public"."assessment_method" AS ENUM('visual', 'survey', 'test', 'specialist');--> statement-breakpoint
CREATE TYPE "public"."document_kind" AS ENUM('photo', 'manual', 'warranty', 'certificate', 'drawing', 'report', 'datasheet', 'invoice', 'other');--> statement-breakpoint
CREATE TYPE "public"."asset_environment" AS ENUM('indoor', 'outdoor', 'harsh');--> statement-breakpoint
CREATE TYPE "public"."inspection_result" AS ENUM('pass', 'pass_with_observations', 'fail');--> statement-breakpoint
CREATE TYPE "public"."inspection_type" AS ENUM('statutory', 'third_party', 'insurance', 'routine', 'warranty', 'commissioning');--> statement-breakpoint
CREATE TYPE "public"."warranty_claim_status" AS ENUM('open', 'accepted', 'rejected', 'closed');--> statement-breakpoint
ALTER TYPE "public"."lifecycle_event_type" ADD VALUE 'inspection_recorded';--> statement-breakpoint
ALTER TYPE "public"."lifecycle_event_type" ADD VALUE 'warranty_registered';--> statement-breakpoint
ALTER TYPE "public"."lifecycle_event_type" ADD VALUE 'warranty_claim';--> statement-breakpoint
CREATE TABLE "asset_evaluations" (
	"asset_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"health" integer,
	"stage" varchar(30) NOT NULL,
	"recommendation" varchar(20) NOT NULL,
	"risk" numeric(7, 2),
	"life_used" numeric(6, 3),
	"remaining_life_years" numeric(6, 2),
	"replacement_year" integer,
	"condition_grade" integer,
	"result" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "condition_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"grade" integer NOT NULL,
	"assessed_on" date NOT NULL,
	"method" "assessment_method" DEFAULT 'visual' NOT NULL,
	"assessor" text,
	"notes" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "condition_grade_range" CHECK ("condition_assessments"."grade" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"title" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" varchar(120) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"storage_key" text NOT NULL,
	"inspection_id" uuid,
	"warranty_id" uuid,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	CONSTRAINT "documents_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "inspections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"inspection_type" "inspection_type" NOT NULL,
	"inspected_on" date NOT NULL,
	"result" "inspection_result" NOT NULL,
	"inspector" text,
	"company" text,
	"certificate_no" varchar(80),
	"findings" text,
	"next_due_on" date,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text
);
--> statement-breakpoint
CREATE TABLE "warranties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"reference" varchar(80),
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"coverage" text,
	"contact" text,
	"notes" text,
	"created_by" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranty_dates" CHECK ("warranties"."end_date" >= "warranties"."start_date")
);
--> statement-breakpoint
CREATE TABLE "warranty_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"warranty_id" uuid NOT NULL,
	"raised_on" date NOT NULL,
	"description" text NOT NULL,
	"claim_ref" varchar(80),
	"status" "warranty_claim_status" DEFAULT 'open' NOT NULL,
	"outcome" text,
	"closed_on" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "replacement_cost" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "environment" "asset_environment" DEFAULT 'indoor' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "engine_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_evaluations" ADD CONSTRAINT "asset_evaluations_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_evaluations" ADD CONSTRAINT "asset_evaluations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condition_assessments" ADD CONSTRAINT "condition_assessments_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condition_assessments" ADD CONSTRAINT "condition_assessments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condition_assessments" ADD CONSTRAINT "condition_assessments_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_warranty_id_warranties_id_fk" FOREIGN KEY ("warranty_id") REFERENCES "public"."warranties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties" ADD CONSTRAINT "warranties_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties" ADD CONSTRAINT "warranties_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_warranty_id_warranties_id_fk" FOREIGN KEY ("warranty_id") REFERENCES "public"."warranties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_evaluations_org_idx" ON "asset_evaluations" USING btree ("org_id","recommendation");--> statement-breakpoint
CREATE INDEX "asset_evaluations_risk_idx" ON "asset_evaluations" USING btree ("org_id","risk");--> statement-breakpoint
CREATE INDEX "condition_assessments_asset_idx" ON "condition_assessments" USING btree ("asset_id","assessed_on");--> statement-breakpoint
CREATE INDEX "documents_asset_idx" ON "documents" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "inspections_asset_idx" ON "inspections" USING btree ("asset_id","inspected_on");--> statement-breakpoint
CREATE INDEX "inspections_due_idx" ON "inspections" USING btree ("next_due_on");--> statement-breakpoint
CREATE INDEX "warranties_asset_idx" ON "warranties" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "warranties_end_idx" ON "warranties" USING btree ("end_date");--> statement-breakpoint
CREATE INDEX "warranty_claims_warranty_idx" ON "warranty_claims" USING btree ("warranty_id");