CREATE TYPE "public"."category_level" AS ENUM('category', 'subcategory', 'type');--> statement-breakpoint
CREATE TYPE "public"."physical_condition" AS ENUM('excellent', 'good', 'fair', 'poor', 'critical', 'not_assessed');--> statement-breakpoint
CREATE TYPE "public"."criticality" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."custom_field_type" AS ENUM('text', 'number', 'date', 'select', 'boolean');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('previewed', 'committed', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."lifecycle_event_type" AS ENUM('created', 'acquired', 'received', 'installed', 'commissioned', 'location_changed', 'ownership_changed', 'status_changed', 'condition_assessed', 'ppm_completed', 'breakdown_reported', 'repair_completed', 'component_replaced', 'refurbished', 'warranty_renewed', 'warranty_expired', 'temporarily_decommissioned', 'permanently_decommissioned', 'replaced', 'disposed', 'archived', 'restored', 'note');--> statement-breakpoint
CREATE TYPE "public"."lifecycle_stage" AS ENUM('planned', 'acquired', 'installed', 'commissioned', 'operational', 'refurbished', 'replaced', 'decommissioned', 'disposed');--> statement-breakpoint
CREATE TYPE "public"."maintenance_class" AS ENUM('maintainable', 'non_maintainable');--> statement-breakpoint
CREATE TYPE "public"."maintenance_strategy" AS ENUM('ppm', 'condition_based', 'run_to_failure', 'statutory', 'none');--> statement-breakpoint
CREATE TYPE "public"."operational_status" AS ENUM('in_service', 'standby', 'under_repair', 'out_of_service', 'decommissioned', 'disposed', 'lost');--> statement-breakpoint
CREATE TYPE "public"."asset_ownership" AS ENUM('client', 'company', 'leased', 'landlord', 'tenant', 'other');--> statement-breakpoint
CREATE TYPE "public"."token_purpose" AS ENUM('invite', 'reset');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('invited', 'active', 'inactive');--> statement-breakpoint
CREATE TABLE "asset_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"parent_id" uuid,
	"level" "category_level" NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" text NOT NULL,
	"discipline_id" uuid,
	"default_useful_life_years" numeric(5, 1),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"asset_code" varchar(40) NOT NULL,
	"qr_ref" varchar(80),
	"legacy_id" varchar(80),
	"asset_tag" varchar(80),
	"name" text NOT NULL,
	"description" text,
	"category_id" uuid NOT NULL,
	"subcategory_id" uuid,
	"type_id" uuid,
	"discipline_id" uuid,
	"parent_asset_id" uuid,
	"is_critical_equipment" boolean DEFAULT false NOT NULL,
	"location_id" uuid NOT NULL,
	"location_path" text NOT NULL,
	"location_detail" text,
	"gps_lat" double precision,
	"gps_lng" double precision,
	"manufacturer" text,
	"brand" text,
	"model_number" text,
	"serial_number" text,
	"capacity" text,
	"rating" text,
	"power_supply" text,
	"technical_specs" text,
	"installation_details" text,
	"operating_parameters" text,
	"meter_type" text,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"supplier" text,
	"purchase_order_no" varchar(60),
	"procurement_date" date,
	"purchase_cost" numeric(14, 2),
	"currency" varchar(3) DEFAULT 'AED' NOT NULL,
	"installation_cost" numeric(14, 2),
	"commissioning_cost" numeric(14, 2),
	"ownership" "asset_ownership",
	"responsible_department" text,
	"responsible_team" text,
	"assigned_contractor" text,
	"acquisition_date" date,
	"installation_date" date,
	"commissioning_date" date,
	"in_service_date" date,
	"useful_life_years" numeric(5, 1),
	"expected_replacement_date" date,
	"warranty_start_date" date,
	"warranty_expiry_date" date,
	"decommissioning_date" date,
	"disposal_date" date,
	"maintenance_class" "maintenance_class" NOT NULL,
	"maintenance_strategy" "maintenance_strategy" DEFAULT 'none' NOT NULL,
	"ppm_required" boolean DEFAULT false NOT NULL,
	"maintenance_frequency" varchar(40),
	"maintenance_responsibility" text,
	"maintenance_contractor" text,
	"service_contract_ref" varchar(80),
	"operational_status" "operational_status" DEFAULT 'in_service' NOT NULL,
	"condition" "physical_condition" DEFAULT 'not_assessed' NOT NULL,
	"criticality" "criticality" DEFAULT 'medium' NOT NULL,
	"lifecycle_stage" "lifecycle_stage" DEFAULT 'operational' NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_nonmaint_no_ppm" CHECK ("assets"."maintenance_class" = 'maintainable' OR ("assets"."ppm_required" = false AND "assets"."maintenance_strategy" IN ('none','run_to_failure'))),
	CONSTRAINT "assets_not_own_parent" CHECK ("assets"."parent_asset_id" IS NULL OR "assets"."parent_asset_id" <> "assets"."id"),
	CONSTRAINT "assets_useful_life_positive" CHECK ("assets"."useful_life_years" IS NULL OR "assets"."useful_life_years" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid,
	"actor_id" uuid,
	"action" varchar(60) NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" varchar(64),
	"summary" text,
	"changes" jsonb,
	"meta" jsonb,
	"ip" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "category_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"label" text NOT NULL,
	"field_type" "custom_field_type" NOT NULL,
	"unit" varchar(20),
	"options" jsonb,
	"required" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disciplines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"file_name" text NOT NULL,
	"status" "import_status" DEFAULT 'previewed' NOT NULL,
	"total_rows" integer NOT NULL,
	"valid_rows" integer NOT NULL,
	"invalid_rows" integer NOT NULL,
	"committed_rows" integer DEFAULT 0 NOT NULL,
	"rows" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "lifecycle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"event_type" "lifecycle_event_type" NOT NULL,
	"event_date" date NOT NULL,
	"description" text NOT NULL,
	"details" jsonb,
	"recorded_by" uuid,
	"approval_required" boolean DEFAULT false NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"related_reference" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "location_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"depth" integer NOT NULL,
	"allow_assets" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "location_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"level_id" uuid NOT NULL,
	"parent_id" uuid,
	"path" text NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"gps_lat" double precision,
	"gps_lng" double precision,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_nodes_sibling_code_uq" UNIQUE NULLS NOT DISTINCT("org_id","parent_id","code")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" text NOT NULL,
	"asset_code_prefix" varchar(10) DEFAULT 'AST' NOT NULL,
	"next_asset_seq" integer DEFAULT 1 NOT NULL,
	"default_currency" varchar(3) DEFAULT 'AED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"module" varchar(40) NOT NULL,
	"action" varchar(20) NOT NULL,
	CONSTRAINT "role_permissions_role_id_module_action_pk" PRIMARY KEY("role_id","module","action")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "user_scopes" (
	"user_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	CONSTRAINT "user_scopes_user_id_location_id_pk" PRIMARY KEY("user_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "user_tokens" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" "token_purpose" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_code" varchar(40) NOT NULL,
	"employee_id" varchar(40),
	"email" varchar(254),
	"full_name" text NOT NULL,
	"job_title" text,
	"password_hash" text,
	"status" "user_status" DEFAULT 'invited' NOT NULL,
	"all_locations" boolean DEFAULT false NOT NULL,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_parent_id_asset_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_discipline_id_disciplines_id_fk" FOREIGN KEY ("discipline_id") REFERENCES "public"."disciplines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_category_id_asset_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_subcategory_id_asset_categories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_type_id_asset_categories_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_discipline_id_disciplines_id_fk" FOREIGN KEY ("discipline_id") REFERENCES "public"."disciplines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_parent_asset_id_assets_id_fk" FOREIGN KEY ("parent_asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_location_id_location_nodes_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_fields" ADD CONSTRAINT "category_fields_category_id_asset_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disciplines" ADD CONSTRAINT "disciplines_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lifecycle_events" ADD CONSTRAINT "lifecycle_events_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lifecycle_events" ADD CONSTRAINT "lifecycle_events_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lifecycle_events" ADD CONSTRAINT "lifecycle_events_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_levels" ADD CONSTRAINT "location_levels_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_nodes" ADD CONSTRAINT "location_nodes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_nodes" ADD CONSTRAINT "location_nodes_level_id_location_levels_id_fk" FOREIGN KEY ("level_id") REFERENCES "public"."location_levels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_nodes" ADD CONSTRAINT "location_nodes_parent_id_location_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_scopes" ADD CONSTRAINT "user_scopes_location_id_location_nodes_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_categories_org_code_uq" ON "asset_categories" USING btree ("org_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_org_code_uq" ON "assets" USING btree ("org_id","asset_code");--> statement-breakpoint
CREATE INDEX "assets_location_path_idx" ON "assets" USING btree ("location_path");--> statement-breakpoint
CREATE INDEX "assets_category_idx" ON "assets" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "assets_serial_idx" ON "assets" USING btree (lower("serial_number"));--> statement-breakpoint
CREATE INDEX "assets_legacy_idx" ON "assets" USING btree ("legacy_id");--> statement-breakpoint
CREATE INDEX "assets_tag_idx" ON "assets" USING btree ("asset_tag");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "category_fields_cat_key_uq" ON "category_fields" USING btree ("category_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "disciplines_org_code_uq" ON "disciplines" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "lifecycle_events_asset_idx" ON "lifecycle_events" USING btree ("asset_id","event_date");--> statement-breakpoint
CREATE UNIQUE INDEX "location_levels_org_depth_uq" ON "location_levels" USING btree ("org_id","depth");--> statement-breakpoint
CREATE INDEX "location_nodes_path_idx" ON "location_nodes" USING btree ("path");--> statement-breakpoint
CREATE INDEX "location_nodes_parent_idx" ON "location_nodes" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_org_code_uq" ON "roles" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_user_code_uq" ON "users" USING btree (lower("user_code"));--> statement-breakpoint
CREATE UNIQUE INDEX "users_employee_id_uq" ON "users" USING btree (lower("employee_id"));--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email"));