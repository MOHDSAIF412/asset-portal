-- Condition assessments and inspections are evidence: append-only. The only change allowed is a
-- one-time void stamp (voided_at/by/reason set from NULL), which keeps the original visible.
CREATE OR REPLACE FUNCTION voidable_history_guard() RETURNS trigger AS $$
DECLARE
  o jsonb;
  n jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    o := to_jsonb(OLD) - 'voided_at' - 'voided_by' - 'void_reason';
    n := to_jsonb(NEW) - 'voided_at' - 'voided_by' - 'void_reason';
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND NEW.voided_by IS NOT NULL
       AND coalesce(NEW.void_reason, '') <> '' AND o = n THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER condition_assessments_append_only
  BEFORE UPDATE OR DELETE ON condition_assessments
  FOR EACH ROW EXECUTE FUNCTION voidable_history_guard();
--> statement-breakpoint
CREATE TRIGGER inspections_append_only
  BEFORE UPDATE OR DELETE ON inspections
  FOR EACH ROW EXECUTE FUNCTION voidable_history_guard();
--> statement-breakpoint
-- Documents, warranties and claims are archived or closed, never hard-deleted.
CREATE TRIGGER documents_no_delete
  BEFORE DELETE ON documents
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER warranties_no_delete
  BEFORE DELETE ON warranties
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER warranty_claims_no_delete
  BEFORE DELETE ON warranty_claims
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
