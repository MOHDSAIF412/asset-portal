CREATE TYPE "public"."work_priority" AS ENUM('emergency', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."work_status" AS ENUM('open', 'in_progress', 'on_hold', 'completed', 'closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."work_type" AS ENUM('planned', 'preventive', 'corrective', 'reactive', 'breakdown', 'condition_based', 'statutory', 'inspection_visit', 'emergency', 'refurbishment', 'component_replacement');--> statement-breakpoint
ALTER TYPE "public"."document_kind" ADD VALUE 'before_photo';--> statement-breakpoint
ALTER TYPE "public"."document_kind" ADD VALUE 'after_photo';--> statement-breakpoint
CREATE TABLE "contractor_sites" (
	"contractor_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	CONSTRAINT "contractor_sites_contractor_id_location_id_pk" PRIMARY KEY("contractor_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "contractors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"trades" text,
	"contact_name" text,
	"phone" varchar(40),
	"email" varchar(254),
	"trade_licence_no" varchar(60),
	"trade_licence_expiry" date,
	"insurance_expiry" date,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" varchar(40) NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ppm_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"title" text NOT NULL,
	"work_type" "work_type" DEFAULT 'preventive' NOT NULL,
	"frequency" varchar(40) NOT NULL,
	"next_due_on" date NOT NULL,
	"lead_days" integer DEFAULT 7 NOT NULL,
	"contractor_id" uuid,
	"assignee_id" uuid,
	"tasks" text,
	"estimated_hours" numeric(8, 2),
	"active" boolean DEFAULT true NOT NULL,
	"paused_reason" text,
	"created_by" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ppm_lead_days" CHECK ("ppm_schedules"."lead_days" BETWEEN 0 AND 90),
	CONSTRAINT "ppm_planned_type" CHECK ("ppm_schedules"."work_type" IN ('planned','preventive','statutory','condition_based','inspection_visit'))
);
--> statement-breakpoint
CREATE TABLE "work_order_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_order_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"from_status" "work_status",
	"to_status" "work_status",
	"note" text,
	"by" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"wo_number" varchar(30) NOT NULL,
	"asset_id" uuid NOT NULL,
	"work_type" "work_type" NOT NULL,
	"priority" "work_priority" DEFAULT 'medium' NOT NULL,
	"status" "work_status" DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"problem" text,
	"reported_on" date NOT NULL,
	"reported_by" text,
	"raised_by" uuid,
	"external_ref" varchar(60),
	"scheduled_for" date,
	"due_by" date,
	"ppm_schedule_id" uuid,
	"contractor_id" uuid,
	"assignee_id" uuid,
	"attended_on" date,
	"completed_on" date,
	"completed_by" uuid,
	"technician" text,
	"work_performed" text,
	"root_cause" text,
	"action_taken" text,
	"recommendations" text,
	"materials" text,
	"parts_replaced" text,
	"labour_hours" numeric(8, 2),
	"labour_cost" numeric(14, 2),
	"parts_cost" numeric(14, 2),
	"contractor_cost" numeric(14, 2),
	"total_cost" numeric(14, 2) GENERATED ALWAYS AS (coalesce(labour_cost, 0) + coalesce(parts_cost, 0) + coalesce(contractor_cost, 0)) STORED,
	"currency" varchar(3) DEFAULT 'AED' NOT NULL,
	"downtime_hours" numeric(10, 2),
	"next_service_on" date,
	"hold_reason" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"verification_notes" text,
	"cancelled_reason" text,
	"is_historical" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wo_costs_positive" CHECK (coalesce("work_orders"."labour_cost",0) >= 0 AND coalesce("work_orders"."parts_cost",0) >= 0 AND coalesce("work_orders"."contractor_cost",0) >= 0 AND coalesce("work_orders"."labour_hours",0) >= 0 AND coalesce("work_orders"."downtime_hours",0) >= 0),
	CONSTRAINT "wo_completed_after_reported" CHECK ("work_orders"."completed_on" IS NULL OR "work_orders"."completed_on" >= "work_orders"."reported_on"),
	CONSTRAINT "wo_closed_is_verified" CHECK ("work_orders"."status" <> 'closed' OR ("work_orders"."completed_on" IS NOT NULL AND "work_orders"."verified_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "work_order_id" uuid;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "wo_prefix" varchar(10) DEFAULT 'WO' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "next_wo_seq" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "maintenance_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "ppm_generated_on" date;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contractor_id" uuid;--> statement-breakpoint
ALTER TABLE "contractor_sites" ADD CONSTRAINT "contractor_sites_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_sites" ADD CONSTRAINT "contractor_sites_location_id_location_nodes_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppm_schedules" ADD CONSTRAINT "ppm_schedules_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_updates" ADD CONSTRAINT "work_order_updates_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_updates" ADD CONSTRAINT "work_order_updates_by_users_id_fk" FOREIGN KEY ("by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_raised_by_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_ppm_schedule_id_ppm_schedules_id_fk" FOREIGN KEY ("ppm_schedule_id") REFERENCES "public"."ppm_schedules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractors_org_code_uq" ON "contractors" USING btree ("org_id",lower("code"));--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","read_at","created_at");--> statement-breakpoint
CREATE INDEX "ppm_schedules_asset_idx" ON "ppm_schedules" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "ppm_schedules_due_idx" ON "ppm_schedules" USING btree ("org_id","next_due_on");--> statement-breakpoint
CREATE INDEX "work_order_updates_wo_idx" ON "work_order_updates" USING btree ("work_order_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_org_number_uq" ON "work_orders" USING btree ("org_id","wo_number");--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_ppm_due_uq" ON "work_orders" USING btree ("ppm_schedule_id","due_by") WHERE "work_orders"."ppm_schedule_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "work_orders_asset_idx" ON "work_orders" USING btree ("asset_id","reported_on");--> statement-breakpoint
CREATE INDEX "work_orders_status_idx" ON "work_orders" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "work_orders_contractor_idx" ON "work_orders" USING btree ("contractor_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE no action ON UPDATE no action;