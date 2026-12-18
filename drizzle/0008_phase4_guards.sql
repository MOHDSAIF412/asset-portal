-- Financial entries are evidence: append-only, corrected by a one-time void stamp.
CREATE TRIGGER financial_entries_append_only
  BEFORE UPDATE OR DELETE ON financial_entries
  FOR EACH ROW EXECUTE FUNCTION voidable_history_guard();
--> statement-breakpoint
-- Replacement plans and disposals are never deleted; once finished they are permanent.
CREATE OR REPLACE FUNCTION finished_record_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% cannot be deleted; cancel instead', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status::text IN ('completed', 'cancelled', 'rejected') THEN
    RAISE EXCEPTION '% record is % and can no longer change', TG_TABLE_NAME, OLD.status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER replacement_plans_guard
  BEFORE UPDATE OR DELETE ON replacement_plans
  FOR EACH ROW EXECUTE FUNCTION finished_record_guard();
--> statement-breakpoint
CREATE TRIGGER asset_disposals_guard
  BEFORE UPDATE OR DELETE ON asset_disposals
  FOR EACH ROW EXECUTE FUNCTION finished_record_guard();
--> statement-breakpoint
-- An asset only becomes "disposed" through a completed, approved disposal, and a completed disposal
-- can't be undone by editing the asset. (Registers imported with already-disposed assets are inserts,
-- which this does not touch.)
CREATE OR REPLACE FUNCTION assets_disposal_guard() RETURNS trigger AS $$
DECLARE
  done boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM asset_disposals d WHERE d.asset_id = NEW.id AND d.status = 'completed') INTO done;
  IF (NEW.operational_status = 'disposed' AND OLD.operational_status <> 'disposed'
      OR NEW.lifecycle_stage = 'disposed' AND OLD.lifecycle_stage <> 'disposed') AND NOT done THEN
    RAISE EXCEPTION 'An asset can only be marked disposed by completing an approved disposal'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_disposal_workflow';
  END IF;
  IF done AND (NEW.operational_status <> 'disposed' OR NEW.lifecycle_stage <> 'disposed') THEN
    RAISE EXCEPTION 'This asset has been disposed; its status can no longer change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_disposal_workflow';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER assets_disposal_guard
  BEFORE UPDATE OF operational_status, lifecycle_stage ON assets
  FOR EACH ROW EXECUTE FUNCTION assets_disposal_guard();
