CREATE TABLE "cafm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"external_id" varchar(100) NOT NULL,
	"number" varchar(60) NOT NULL,
	"status" varchar(60) NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"note" text,
	"priority" text,
	"technician" text,
	"place_id" uuid,
	"reported_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"work_order_id" uuid,
	"no_asset" boolean DEFAULT false NOT NULL,
	CONSTRAINT "cafm_calls_one_answer" CHECK (NOT ("cafm_calls"."no_asset" AND "cafm_calls"."work_order_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "cafm_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"reference" varchar(200) NOT NULL,
	"name" text,
	"location_id" uuid,
	"linked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cafm_sync" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone,
	"running" boolean DEFAULT false NOT NULL,
	"succeeded_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "cafm_calls" ADD CONSTRAINT "cafm_calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_calls" ADD CONSTRAINT "cafm_calls_place_id_cafm_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."cafm_places"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_calls" ADD CONSTRAINT "cafm_calls_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_places" ADD CONSTRAINT "cafm_places_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_places" ADD CONSTRAINT "cafm_places_location_id_location_nodes_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_places" ADD CONSTRAINT "cafm_places_linked_by_users_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cafm_sync" ADD CONSTRAINT "cafm_sync_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cafm_calls_external_uq" ON "cafm_calls" USING btree ("org_id","external_id");--> statement-breakpoint
CREATE INDEX "cafm_calls_reported_idx" ON "cafm_calls" USING btree ("org_id","reported_at");--> statement-breakpoint
CREATE INDEX "cafm_calls_place_idx" ON "cafm_calls" USING btree ("place_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cafm_places_ref_uq" ON "cafm_places" USING btree ("org_id","reference");