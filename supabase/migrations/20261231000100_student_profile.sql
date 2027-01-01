-- The full Add Student form, several instructors per batch, one instructor per mobile number
-- and student IDs that start with the branch's initials.
SET search_path TO forge, extensions, public;

ALTER TABLE members
    ADD COLUMN IF NOT EXISTS gender text CONSTRAINT "CK_members_gender" CHECK (gender IN ('female', 'male', 'other')),
    ADD COLUMN IF NOT EXISTS marital_status text CONSTRAINT "CK_members_marital_status" CHECK (marital_status IN ('married', 'unmarried', 'unspecified')),
    ADD COLUMN IF NOT EXISTS address character varying(500),
    ADD COLUMN IF NOT EXISTS emergency_contact character varying(32),
    ADD COLUMN IF NOT EXISTS emergency_relation character varying(40),
    -- R2 object names. The files themselves never go into the database.
    ADD COLUMN IF NOT EXISTS photo_ref character varying(200),
    ADD COLUMN IF NOT EXISTS document1_ref character varying(200),
    ADD COLUMN IF NOT EXISTS document2_ref character varying(200),
    ADD COLUMN IF NOT EXISTS expires_on date,
    ADD COLUMN IF NOT EXISTS discount_minor bigint CONSTRAINT "CK_members_discount" CHECK (discount_minor >= 0),
    -- How many more fee invoices get the discount. NULL means every one.
    ADD COLUMN IF NOT EXISTS discount_left integer CONSTRAINT "CK_members_discount_left" CHECK (discount_left >= 0);

-- A batch may have several instructors. batches.instructor_id stays as the first one, who takes the class sessions.
CREATE TABLE IF NOT EXISTS batch_instructors (
    batch_id text NOT NULL,
    trainer_id text NOT NULL,
    branch_id text NOT NULL,
    position smallint NOT NULL,
    CONSTRAINT "PK_batch_instructors" PRIMARY KEY (batch_id, trainer_id),
    CONSTRAINT "FK_batch_instructors_batches_batch_id" FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_batch_instructors_trainers_trainer_id" FOREIGN KEY (trainer_id) REFERENCES trainers (id) ON DELETE CASCADE,
    CONSTRAINT "FK_batch_instructors_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_batch_instructors_trainer" ON batch_instructors (trainer_id);
INSERT INTO batch_instructors (batch_id, trainer_id, branch_id, position)
    SELECT id, instructor_id, branch_id, 0 FROM batches WHERE instructor_id IS NOT NULL
    ON CONFLICT DO NOTHING;
REVOKE ALL ON batch_instructors FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON batch_instructors TO forge_runtime;

-- Keeps the list right when only batches.instructor_id is written, as the app version before this one does
-- between this migration and its deploy.
CREATE OR REPLACE FUNCTION forge.sync_batch_instructor() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.instructor_id IS NOT DISTINCT FROM OLD.instructor_id THEN RETURN NEW; END IF;
    DELETE FROM forge.batch_instructors WHERE batch_id = NEW.id AND trainer_id = OLD.instructor_id;
  END IF;
  IF NEW.instructor_id IS NOT NULL THEN
    INSERT INTO forge.batch_instructors (batch_id, trainer_id, branch_id, position)
    VALUES (NEW.id, NEW.instructor_id, NEW.branch_id, 0) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION forge.sync_batch_instructor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.sync_batch_instructor() TO forge_runtime;
DROP TRIGGER IF EXISTS "TR_batches_instructor" ON batches;
CREATE TRIGGER "TR_batches_instructor" AFTER INSERT OR UPDATE OF instructor_id ON batches
    FOR EACH ROW EXECUTE FUNCTION forge.sync_batch_instructor();

-- Within a branch, two instructors never share a mobile number (compared on its last ten digits).
CREATE UNIQUE INDEX IF NOT EXISTS "IX_trainers_branch_mobile" ON trainers (branch_id, (right(regexp_replace(phone, '\D', '', 'g'), 10)))
    WHERE phone IS NOT NULL AND phone ~ '\d';

-- "B Elite" gives BE, "Koramangala" gives KOR.
CREATE OR REPLACE FUNCTION forge.branch_initials(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT upper(CASE WHEN count(*) >= 2 THEN left(min(word) FILTER (WHERE n = 1), 1) || left(min(word) FILTER (WHERE n = 2), 1)
                    ELSE coalesce(left(min(word), 3), 'ST') END)
  FROM regexp_split_to_table(btrim(regexp_replace(p_name, '[^A-Za-z]+', ' ', 'g')), ' ') WITH ORDINALITY AS w(word, n)
  WHERE word <> ''
$fn$;

-- New students get IDs like BE-0001. A later branch with the same initials gets BE2-0001, so IDs do not repeat.
CREATE OR REPLACE FUNCTION forge.set_member_code() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_branch record;
  v_initials text;
  v_same integer;
  v_number text;
BEGIN
  IF NEW.member_code !~ '^M-[0-9]+$' THEN RETURN NEW; END IF;
  SELECT id, name, created_at INTO v_branch FROM forge.branches WHERE id = NEW.branch_id;
  v_initials := forge.branch_initials(v_branch.name);
  SELECT count(*) INTO v_same FROM forge.branches b
    WHERE forge.branch_initials(b.name) = v_initials AND (b.created_at, b.id) < (v_branch.created_at, v_branch.id);
  v_number := ltrim(substr(NEW.member_code, 3), '0');
  NEW.member_code := v_initials || CASE WHEN v_same > 0 THEN (v_same + 1)::text ELSE '' END || '-' || lpad(v_number, greatest(4, length(v_number)), '0');
  RETURN NEW;
END;
$fn$;
GRANT EXECUTE ON FUNCTION forge.branch_initials(text), forge.set_member_code() TO forge_runtime;

DROP TRIGGER IF EXISTS "TR_members_code" ON members;
CREATE TRIGGER "TR_members_code" BEFORE INSERT ON members FOR EACH ROW EXECUTE FUNCTION forge.set_member_code();

RESET search_path;
