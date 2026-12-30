-- Part checks and replacements are evidence, like condition assessments: append-only, with a one-time void stamp.
CREATE TRIGGER part_records_append_only
  BEFORE UPDATE OR DELETE ON part_records
  FOR EACH ROW EXECUTE FUNCTION voidable_history_guard();
