CREATE TABLE "spare_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" text NOT NULL,
	"unit" varchar(12) NOT NULL,
	"location_id" uuid,
	"shelf" varchar(60),
	"category_id" uuid,
	"manufacturer" text,
	"supplier" text,
	"notes" text,
	"min_level" numeric(12, 2),
	"on_hand" numeric(12, 2) DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spare_parts_not_negative" CHECK ("spare_parts"."on_hand" >= 0 AND coalesce("spare_parts"."min_level", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"spare_part_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"quantity" numeric(12, 2) NOT NULL,
	"balance" numeric(12, 2) NOT NULL,
	"work_order_id" uuid,
	"reference" varchar(120),
	"note" text,
	"by" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_movements_kind" CHECK (("stock_movements"."kind" IN ('opening','received') AND "stock_movements"."quantity" > 0 AND "stock_movements"."work_order_id" IS NULL) OR ("stock_movements"."kind" = 'counted' AND "stock_movements"."work_order_id" IS NULL) OR ("stock_movements"."kind" = 'used' AND "stock_movements"."quantity" < 0 AND "stock_movements"."work_order_id" IS NOT NULL) OR ("stock_movements"."kind" = 'returned' AND "stock_movements"."quantity" > 0 AND "stock_movements"."work_order_id" IS NOT NULL)),
	CONSTRAINT "stock_movements_balance" CHECK ("stock_movements"."balance" >= 0)
);
--> statement-breakpoint
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_location_id_location_nodes_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_category_id_asset_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."asset_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_spare_part_id_spare_parts_id_fk" FOREIGN KEY ("spare_part_id") REFERENCES "public"."spare_parts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_by_users_id_fk" FOREIGN KEY ("by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "spare_parts_code_store_uq" ON "spare_parts" USING btree ("org_id",lower("code"),coalesce("location_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE INDEX "stock_movements_part_idx" ON "stock_movements" USING btree ("spare_part_id","at");--> statement-breakpoint
CREATE INDEX "stock_movements_wo_idx" ON "stock_movements" USING btree ("work_order_id");