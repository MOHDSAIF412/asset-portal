CREATE TABLE "part_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"part_key" varchar(40) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"state" varchar(20),
	"done_on" date NOT NULL,
	"done_by" text,
	"reference" varchar(120),
	"notes" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "part_records_kind" CHECK (("part_records"."kind" = 'check' AND "part_records"."state" IS NOT NULL AND "part_records"."state" IN ('good','worn','poor','not_usable')) OR ("part_records"."kind" = 'replacement' AND "part_records"."state" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "part_records" ADD CONSTRAINT "part_records_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_records" ADD CONSTRAINT "part_records_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_records" ADD CONSTRAINT "part_records_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "part_records_asset_idx" ON "part_records" USING btree ("asset_id","part_key","done_on");