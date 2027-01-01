-- Phase 0: dance styles, levels, recurring weekly batches and guardians.
-- Every row is branch-scoped like the rest of Forge.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS dance_styles (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(80) NOT NULL,
    description character varying(500),
    color character(7),
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_dance_styles" PRIMARY KEY (id),
    CONSTRAINT "FK_dance_styles_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_dance_styles_color" CHECK (color IS NULL OR color ~ '^#[0-9A-F]{6}$'),
    CONSTRAINT "CK_dance_styles_name" CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_dance_styles_branch_name" ON dance_styles (branch_id, lower(name));

CREATE TABLE IF NOT EXISTS dance_levels (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(80) NOT NULL,
    sort_order integer NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_dance_levels" PRIMARY KEY (id),
    CONSTRAINT "FK_dance_levels_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_dance_levels_name" CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_dance_levels_branch_name" ON dance_levels (branch_id, lower(name));

-- A batch is a recurring weekly class: style + level + age group + days/time + room
-- + instructor + capacity. Class sessions are generated from it a few weeks ahead.
CREATE TABLE IF NOT EXISTS batches (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(120) NOT NULL,
    style_id text NOT NULL,
    level_id text,
    instructor_id text,
    age_group character varying(40),
    weekdays smallint[] NOT NULL,
    start_time time without time zone NOT NULL,
    duration_minutes integer NOT NULL,
    room character varying(120),
    capacity integer NOT NULL,
    starts_on date NOT NULL,
    ends_on date,
    status character varying(16) NOT NULL DEFAULT 'active',
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_batches" PRIMARY KEY (id),
    CONSTRAINT "FK_batches_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_batches_dance_styles_style_id" FOREIGN KEY (style_id) REFERENCES dance_styles (id),
    CONSTRAINT "FK_batches_dance_levels_level_id" FOREIGN KEY (level_id) REFERENCES dance_levels (id),
    CONSTRAINT "FK_batches_trainers_instructor_id" FOREIGN KEY (instructor_id) REFERENCES trainers (id),
    CONSTRAINT "CK_batches_weekdays" CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
    CONSTRAINT "CK_batches_duration" CHECK (duration_minutes BETWEEN 15 AND 480),
    CONSTRAINT "CK_batches_capacity" CHECK (capacity BETWEEN 1 AND 500),
    CONSTRAINT "CK_batches_dates" CHECK (ends_on IS NULL OR ends_on >= starts_on),
    CONSTRAINT "CK_batches_status" CHECK (status IN ('active', 'paused', 'archived'))
);
CREATE INDEX IF NOT EXISTS "IX_batches_branch_status" ON batches (branch_id, status, name);

CREATE TABLE IF NOT EXISTS batch_members (
    batch_id text NOT NULL,
    member_id text NOT NULL,
    branch_id text NOT NULL,
    joined_on date NOT NULL,
    left_on date,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_batch_members" PRIMARY KEY (batch_id, member_id),
    CONSTRAINT "FK_batch_members_batches_batch_id" FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_batch_members_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_batch_members_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_batch_members_dates" CHECK (left_on IS NULL OR left_on >= joined_on)
);
CREATE INDEX IF NOT EXISTS "IX_batch_members_member" ON batch_members (member_id) WHERE left_on IS NULL;

ALTER TABLE classes ADD COLUMN IF NOT EXISTS batch_id text REFERENCES batches (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "IX_classes_batch_starts_at" ON classes (batch_id, starts_at) WHERE batch_id IS NOT NULL;

-- Students: date of birth decides who is a minor (fees and reminders then go to a guardian).
ALTER TABLE members ADD COLUMN IF NOT EXISTS date_of_birth date;

CREATE TABLE IF NOT EXISTS guardians (
    id text NOT NULL,
    branch_id text NOT NULL,
    full_name character varying(200) NOT NULL,
    relationship character varying(40) NOT NULL DEFAULT 'parent',
    phone character varying(32),
    email character varying(320),
    -- Optional app login for the guardian (Phase 3 member app).
    user_id text REFERENCES users (id) ON DELETE SET NULL,
    notes character varying(1000),
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_guardians" PRIMARY KEY (id),
    CONSTRAINT "FK_guardians_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_guardians_contact" CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS "IX_guardians_branch_phone" ON guardians (branch_id, phone);

CREATE TABLE IF NOT EXISTS member_guardians (
    member_id text NOT NULL,
    guardian_id text NOT NULL,
    branch_id text NOT NULL,
    is_primary boolean NOT NULL DEFAULT false,
    receives_billing boolean NOT NULL DEFAULT true,
    receives_reminders boolean NOT NULL DEFAULT true,
    -- Consent to photograph/record the child in class (needed for live-class recording later).
    media_consent boolean NOT NULL DEFAULT false,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_member_guardians" PRIMARY KEY (member_id, guardian_id),
    CONSTRAINT "FK_member_guardians_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_member_guardians_guardians_guardian_id" FOREIGN KEY (guardian_id) REFERENCES guardians (id) ON DELETE CASCADE,
    CONSTRAINT "FK_member_guardians_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_member_guardians_guardian" ON member_guardians (guardian_id);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_member_guardians_one_primary" ON member_guardians (member_id) WHERE is_primary;

-- Creates class sessions for a batch on its weekdays between two dates, in the
-- branch's time zone. Safe to run again: existing sessions are skipped.
CREATE OR REPLACE FUNCTION forge.generate_batch_sessions(p_batch_id text, p_from date, p_to date, p_actor text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_batch forge.batches%ROWTYPE;
  v_tz text;
  v_style text;
  v_count integer := 0;
  v_day date;
  v_start timestamptz;
BEGIN
  SELECT * INTO v_batch FROM forge.batches WHERE id = p_batch_id FOR SHARE;
  IF NOT FOUND OR v_batch.status <> 'active' THEN RETURN 0; END IF;
  SELECT time_zone INTO v_tz FROM forge.branches WHERE id = v_batch.branch_id;
  SELECT name INTO v_style FROM forge.dance_styles WHERE id = v_batch.style_id;
  FOR v_day IN SELECT d::date FROM generate_series(
      greatest(p_from, v_batch.starts_on), least(p_to, coalesce(v_batch.ends_on, p_to)), interval '1 day') AS d LOOP
    CONTINUE WHEN NOT (extract(isodow FROM v_day)::smallint = ANY (v_batch.weekdays));
    v_start := (v_day + v_batch.start_time) AT TIME ZONE v_tz;
    INSERT INTO forge.classes (id, branch_id, name, trainer_id, starts_at, ends_at, capacity, status, version,
      created_by, created_at, delivery_mode, location, batch_id)
    VALUES ('cls_' || replace(gen_random_uuid()::text, '-', ''), v_batch.branch_id, v_batch.name, v_batch.instructor_id,
      v_start, v_start + make_interval(mins => v_batch.duration_minutes), v_batch.capacity, 'scheduled', 1,
      p_actor, now(), 'in_person', v_batch.room, v_batch.id)
    ON CONFLICT (batch_id, starts_at) WHERE batch_id IS NOT NULL DO NOTHING;
    IF FOUND THEN v_count := v_count + 1; END IF;
  END LOOP;
  RETURN v_count;
END;
$fn$;

-- Keeps every active batch scheduled four weeks ahead. Runs from pg_cron daily.
CREATE OR REPLACE FUNCTION forge.extend_batch_schedules() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_batch record;
BEGIN
  FOR v_batch IN SELECT b.id, br.time_zone FROM forge.batches b JOIN forge.branches br ON br.id = b.branch_id
      WHERE b.status = 'active' ORDER BY b.id LOOP
    BEGIN
      PERFORM forge.generate_batch_sessions(v_batch.id, (now() AT TIME ZONE v_batch.time_zone)::date,
        (now() AT TIME ZONE v_batch.time_zone)::date + 28, 'system');
    EXCEPTION WHEN exclusion_violation THEN
      -- Instructor double-booked: skip this batch, staff will see the gap in the schedule.
      NULL;
    END;
  END LOOP;
END;
$fn$;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.schedule('forge-batch-schedules', '15 0 * * *', 'SELECT forge.extend_batch_schedules()');
  END IF;
END;
$cron$;

GRANT SELECT, INSERT, UPDATE, DELETE ON dance_styles, dance_levels, batches, batch_members, guardians, member_guardians TO forge_runtime;
GRANT EXECUTE ON FUNCTION forge.generate_batch_sessions(text, date, date, text) TO forge_runtime;
