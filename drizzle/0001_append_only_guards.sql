-- History tables are append-only. Corrections are recorded as new rows, never edits.
CREATE OR REPLACE FUNCTION forbid_history_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
-- Assets are archived, never hard-deleted.
CREATE TRIGGER assets_no_delete
  BEFORE DELETE ON assets
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
-- Lifecycle events may be approved once (approved_by/approved_at set from NULL); nothing else may change.
CREATE OR REPLACE FUNCTION lifecycle_events_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL AND NEW.approved_by IS NOT NULL
     AND OLD.approval_required
     AND (NEW.id, NEW.asset_id, NEW.event_type, NEW.event_date, NEW.description, NEW.details,
          NEW.recorded_by, NEW.approval_required, NEW.related_reference, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.asset_id, OLD.event_type, OLD.event_date, OLD.description, OLD.details,
          OLD.recorded_by, OLD.approval_required, OLD.related_reference, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'lifecycle_events is append-only: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER lifecycle_events_append_only ON lifecycle_events;
--> statement-breakpoint
CREATE TRIGGER lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION lifecycle_events_guard();
