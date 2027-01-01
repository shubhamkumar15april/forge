-- Phase 1: biometric access rules.
--   * access_windows: a student's own allowed days and times (otherwise their batch schedule is used)
--   * access_overrides: manual allow / block with a reason, optionally until a time
--   * member_access_state: the current decision per student, so screens and the scheduler read
--     one small row instead of recomputing from invoices, memberships and batches
-- The branch policy lives in forge.settings under the key 'access_policy'.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS access_windows (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    label character varying(80),
    weekdays smallint[] NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_access_windows" PRIMARY KEY (id),
    CONSTRAINT "FK_access_windows_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_access_windows_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_access_windows_weekdays" CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
    CONSTRAINT "CK_access_windows_times" CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS "IX_access_windows_branch_member" ON access_windows (branch_id, member_id);

CREATE TABLE IF NOT EXISTS access_overrides (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    kind character varying(8) NOT NULL,
    reason character varying(300) NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    revoked_at timestamp with time zone,
    revoked_by text,
    CONSTRAINT "PK_access_overrides" PRIMARY KEY (id),
    CONSTRAINT "FK_access_overrides_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_access_overrides_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_access_overrides_kind" CHECK (kind IN ('allow', 'block')),
    CONSTRAINT "CK_access_overrides_dates" CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS "IX_access_overrides_live" ON access_overrides (branch_id, member_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS member_access_state (
    branch_id text NOT NULL,
    member_id text NOT NULL,
    allowed boolean NOT NULL DEFAULT false,
    code character varying(32) NOT NULL DEFAULT 'pending',
    reason character varying(300) NOT NULL DEFAULT 'Waiting for the first check.',
    valid_until timestamp with time zone,
    next_check_at timestamp with time zone NOT NULL DEFAULT now(),
    evaluated_at timestamp with time zone,
    changed_at timestamp with time zone,
    CONSTRAINT "PK_member_access_state" PRIMARY KEY (branch_id, member_id),
    CONSTRAINT "FK_member_access_state_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_member_access_state_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_member_access_state_due" ON member_access_state (next_check_at);
CREATE INDEX IF NOT EXISTS "IX_member_access_state_branch_code" ON member_access_state (branch_id, allowed, code, member_id);

-- Marks a student for re-checking on the next scheduler run. Cheap and idempotent.
CREATE OR REPLACE FUNCTION forge.touch_member_access(p_branch_id text, p_member_id text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $fn$
  INSERT INTO forge.member_access_state (branch_id, member_id, next_check_at)
  SELECT p_branch_id, p_member_id, now()
  WHERE p_branch_id IS NOT NULL AND p_member_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM forge.members m WHERE m.id = p_member_id AND m.branch_id = p_branch_id)
  ON CONFLICT (branch_id, member_id) DO UPDATE SET next_check_at = least(forge.member_access_state.next_check_at, now());
$fn$;

CREATE OR REPLACE FUNCTION forge.touch_member_access_trigger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM forge.touch_member_access(OLD.branch_id, OLD.member_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM forge.touch_member_access(NEW.branch_id, NEW.member_id);
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION forge.touch_member_row_access_trigger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM forge.touch_member_access(NEW.branch_id, NEW.id);
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION forge.touch_batch_access_trigger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF NEW.weekdays IS DISTINCT FROM OLD.weekdays OR NEW.start_time IS DISTINCT FROM OLD.start_time
     OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.starts_on IS DISTINCT FROM OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on THEN
    UPDATE forge.member_access_state s SET next_check_at = least(s.next_check_at, now())
    FROM forge.batch_members bm
    WHERE bm.batch_id = NEW.id AND bm.left_on IS NULL AND s.branch_id = bm.branch_id AND s.member_id = bm.member_id;
  END IF;
  RETURN NULL;
END;
$fn$;

-- Fee, plan and batch changes re-check the student automatically, so no screen or job has to remember to.
DROP TRIGGER IF EXISTS "TR_members_access" ON members;
CREATE TRIGGER "TR_members_access" AFTER INSERT OR UPDATE OF status ON members
  FOR EACH ROW EXECUTE FUNCTION forge.touch_member_row_access_trigger();
DROP TRIGGER IF EXISTS "TR_invoices_access" ON invoices;
CREATE TRIGGER "TR_invoices_access" AFTER INSERT OR UPDATE OF status, due_date OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION forge.touch_member_access_trigger();
DROP TRIGGER IF EXISTS "TR_memberships_access" ON memberships;
CREATE TRIGGER "TR_memberships_access" AFTER INSERT OR UPDATE OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION forge.touch_member_access_trigger();
DROP TRIGGER IF EXISTS "TR_batch_members_access" ON batch_members;
CREATE TRIGGER "TR_batch_members_access" AFTER INSERT OR UPDATE OR DELETE ON batch_members
  FOR EACH ROW EXECUTE FUNCTION forge.touch_member_access_trigger();
DROP TRIGGER IF EXISTS "TR_batches_access" ON batches;
CREATE TRIGGER "TR_batches_access" AFTER UPDATE ON batches
  FOR EACH ROW EXECUTE FUNCTION forge.touch_batch_access_trigger();

-- Existing students get a state row so the first scheduler run checks them.
INSERT INTO member_access_state (branch_id, member_id, next_check_at)
SELECT branch_id, id, now() FROM members WHERE status <> 'anonymized'
ON CONFLICT DO NOTHING;

REVOKE ALL ON access_windows, access_overrides, member_access_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON access_windows, access_overrides, member_access_state TO forge_runtime;
REVOKE ALL ON FUNCTION forge.touch_member_access(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.touch_member_access(text, text) TO forge_runtime;

RESET search_path;
