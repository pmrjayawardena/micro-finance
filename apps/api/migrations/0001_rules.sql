CREATE SEQUENCE client_code_seq;--> statement-breakpoint
CREATE SEQUENCE group_code_seq;--> statement-breakpoint
CREATE SEQUENCE loan_number_seq;--> statement-breakpoint
CREATE SEQUENCE meeting_code_seq;--> statement-breakpoint
CREATE SEQUENCE receipt_no_seq;--> statement-breakpoint
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;--> statement-breakpoint
CREATE TRIGGER journal_entries_locked BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER journal_lines_locked BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER audit_log_locked BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE FUNCTION journal_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT coalesce(sum(debit),0) - coalesce(sum(credit),0) FROM journal_lines WHERE journal_id = NEW.journal_id) <> 0 THEN
    RAISE EXCEPTION 'journal % does not balance', NEW.journal_id;
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_must_balance();--> statement-breakpoint
INSERT INTO gl_accounts (code, key, name, type) VALUES
  ('1000', 'cash', 'Cash in hand', 'asset'),
  ('1010', 'bank', 'Bank', 'asset'),
  ('1100', 'loans_receivable', 'Loans receivable', 'asset'),
  ('2000', 'insurance_payable', 'Insurance payable', 'liability'),
  ('3000', 'capital', 'Capital', 'equity'),
  ('4000', 'interest_income', 'Interest income', 'income'),
  ('4010', 'fee_income', 'Processing fee income', 'income'),
  ('5000', 'loan_losses', 'Loan losses', 'expense'),
  ('5100', 'operating_expenses', 'Operating expenses', 'expense');
