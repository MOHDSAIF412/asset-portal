-- Stock history is append-only: a wrong entry is put right with a new count, never edited.
CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
-- Spare parts are retired, never hard-deleted.
CREATE TRIGGER spare_parts_no_delete
  BEFORE DELETE ON spare_parts
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
