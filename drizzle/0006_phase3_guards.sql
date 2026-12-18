-- Work orders: never deleted. Once closed (verified) or cancelled they are part of the asset's
-- permanent service history and cannot change; corrections go in work_order_updates.
CREATE OR REPLACE FUNCTION work_orders_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'work_orders cannot be deleted; cancel instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'work order % is % and can no longer change', OLD.wo_number, OLD.status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER work_orders_guard
  BEFORE UPDATE OR DELETE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION work_orders_guard();
--> statement-breakpoint
CREATE TRIGGER work_order_updates_append_only
  BEFORE UPDATE OR DELETE ON work_order_updates
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
-- Planned maintenance only for maintainable assets (the spec's rule, enforced in the database too).
CREATE OR REPLACE FUNCTION ppm_schedules_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ppm_schedules cannot be deleted; archive instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.archived_at IS NULL AND NEW.active AND NOT EXISTS (
    SELECT 1 FROM assets a WHERE a.id = NEW.asset_id AND a.maintenance_class = 'maintainable'
  ) THEN
    RAISE EXCEPTION 'PPM schedules are only allowed on maintainable assets' USING ERRCODE = 'check_violation', CONSTRAINT = 'ppm_maintainable_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ppm_schedules_guard
  BEFORE INSERT OR UPDATE OR DELETE ON ppm_schedules
  FOR EACH ROW EXECUTE FUNCTION ppm_schedules_guard();
--> statement-breakpoint
CREATE TRIGGER contractors_no_delete
  BEFORE DELETE ON contractors
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
