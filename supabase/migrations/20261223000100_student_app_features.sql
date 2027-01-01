-- Student app: shout outs, practice and diet plans, videos, notifications, slot booking and leave.
--   * app_items:          everything staff publish to students besides banners and events
--   * app_slots:          weekly bookable times (personal training, studio practice, trials)
--   * app_slot_bookings:  who booked which time
--   * app_leave_requests: leave asked for by students and the answer
--   * app_settings.extras: payment details, chat rules and the leave note
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS app_items (
    id text NOT NULL,
    branch_id text NOT NULL,
    kind character varying(16) NOT NULL,
    title character varying(120) NOT NULL,
    body character varying(2000),
    image_ref character varying(600),
    background character varying(24) NOT NULL DEFAULT 'brand',
    link character varying(600),
    -- The part only one kind has: people of a shout out, days or meals of a plan, a video's heading.
    data jsonb NOT NULL DEFAULT '{}',
    -- Who gets it: 'all', 'batch:<id>', 'style:<id>' or 'student:<id>'.
    targets text[] NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    status character varying(12) NOT NULL DEFAULT 'draft',
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_items" PRIMARY KEY (id),
    CONSTRAINT "FK_app_items_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_items_kind" CHECK (kind IN ('shoutout', 'practice', 'diet', 'video', 'notification')),
    CONSTRAINT "CK_app_items_title" CHECK (length(btrim(title)) > 0),
    CONSTRAINT "CK_app_items_status" CHECK (status IN ('draft', 'published')),
    CONSTRAINT "CK_app_items_dates" CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT "CK_app_items_targets" CHECK (cardinality(targets) BETWEEN 1 AND 200),
    CONSTRAINT "CK_app_items_data" CHECK (jsonb_typeof(data) = 'object' AND length(data::text) <= 32768)
);
CREATE INDEX IF NOT EXISTS "IX_app_items_branch" ON app_items (branch_id, kind, status, starts_at DESC);

CREATE TABLE IF NOT EXISTS app_slots (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(80) NOT NULL,
    details character varying(500),
    instructor character varying(120),
    room character varying(120),
    weekdays smallint[] NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    slot_minutes integer NOT NULL,
    places integer NOT NULL,
    days_ahead integer NOT NULL DEFAULT 14,
    cancel_hours integer NOT NULL DEFAULT 4,
    max_active integer NOT NULL DEFAULT 3,
    closed_days date[] NOT NULL DEFAULT '{}',
    targets text[] NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'active',
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_slots" PRIMARY KEY (id),
    CONSTRAINT "FK_app_slots_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_slots_name" CHECK (length(btrim(name)) > 0),
    CONSTRAINT "CK_app_slots_weekdays" CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
    CONSTRAINT "CK_app_slots_times" CHECK (slot_minutes BETWEEN 10 AND 480 AND extract(epoch FROM end_time - start_time) >= slot_minutes * 60),
    CONSTRAINT "CK_app_slots_limits" CHECK (places BETWEEN 1 AND 200 AND days_ahead BETWEEN 1 AND 60 AND cancel_hours BETWEEN 0 AND 168 AND max_active BETWEEN 1 AND 30),
    CONSTRAINT "CK_app_slots_closed" CHECK (cardinality(closed_days) <= 100),
    CONSTRAINT "CK_app_slots_targets" CHECK (cardinality(targets) BETWEEN 1 AND 200),
    CONSTRAINT "CK_app_slots_status" CHECK (status IN ('active', 'paused'))
);
CREATE INDEX IF NOT EXISTS "IX_app_slots_branch" ON app_slots (branch_id, status);

CREATE TABLE IF NOT EXISTS app_slot_bookings (
    id text NOT NULL,
    slot_id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'booked',
    cancelled_by character varying(8),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_slot_bookings" PRIMARY KEY (id),
    CONSTRAINT "FK_app_slot_bookings_app_slots_slot_id" FOREIGN KEY (slot_id) REFERENCES app_slots (id) ON DELETE CASCADE,
    CONSTRAINT "FK_app_slot_bookings_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_app_slot_bookings_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_slot_bookings_dates" CHECK (ends_at > starts_at),
    CONSTRAINT "CK_app_slot_bookings_status" CHECK (
      (status = 'booked' AND cancelled_by IS NULL) OR (status = 'cancelled' AND cancelled_by IN ('student', 'staff'))
    )
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_app_slot_bookings_once" ON app_slot_bookings (slot_id, starts_at, member_id) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS "IX_app_slot_bookings_branch" ON app_slot_bookings (branch_id, starts_at);
CREATE INDEX IF NOT EXISTS "IX_app_slot_bookings_member" ON app_slot_bookings (member_id, starts_at);

CREATE TABLE IF NOT EXISTS app_leave_requests (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    reason character varying(500) NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'pending',
    staff_note character varying(300),
    decided_by text,
    decided_at timestamp with time zone,
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_leave_requests" PRIMARY KEY (id),
    CONSTRAINT "FK_app_leave_requests_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_app_leave_requests_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_leave_requests_dates" CHECK (to_date >= from_date AND to_date - from_date <= 180),
    CONSTRAINT "CK_app_leave_requests_status" CHECK (status IN ('pending', 'approved', 'declined', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "IX_app_leave_requests_branch" ON app_leave_requests (branch_id, status, from_date);
CREATE INDEX IF NOT EXISTS "IX_app_leave_requests_member" ON app_leave_requests (member_id, from_date);

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}';
ALTER TABLE app_settings DROP CONSTRAINT IF EXISTS "CK_app_settings_extras";
ALTER TABLE app_settings ADD CONSTRAINT "CK_app_settings_extras" CHECK (jsonb_typeof(extras) = 'object' AND length(extras::text) <= 8192);

GRANT SELECT, INSERT, UPDATE, DELETE ON app_items, app_slots, app_slot_bookings, app_leave_requests TO forge_runtime;
REVOKE ALL ON app_items, app_slots, app_slot_bookings, app_leave_requests FROM PUBLIC, anon, authenticated;
