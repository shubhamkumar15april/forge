-- Phase 8: live classes and meetings. Video, audio, chat and who is in the room never touch the
-- database: they run on Cloudflare Realtime and a Durable Object. These tables hold the timetable,
-- who is invited, and the attendance saved when a class ends.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS meetings (
    id text NOT NULL,
    branch_id text NOT NULL,
    title character varying(120) NOT NULL,
    details character varying(1000),
    -- meeting: everyone sees everyone. class: students see the hosts, hosts see everyone. broadcast: only hosts are seen.
    format character varying(12) NOT NULL,
    -- everyone: any student of the branch walks in. invited: anyone else waits until a host lets them in.
    access character varying(12) NOT NULL,
    -- 'all', or any mix of batch:<id>, style:<id> and student:<id>, as in app_items.
    targets text[] NOT NULL,
    host_id text NOT NULL,
    staff_ids text[] NOT NULL DEFAULT '{}',
    quality character varying(12) NOT NULL DEFAULT 'standard',
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    -- 0 sends no reminder.
    remind_minutes integer NOT NULL DEFAULT 15,
    reminder_sent_at timestamp with time zone,
    series_id text,
    status character varying(12) NOT NULL DEFAULT 'scheduled',
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    -- Video and sound sent to the people in it, as their apps measured it.
    bytes_used bigint NOT NULL DEFAULT 0,
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT date_trunc('milliseconds', now()),
    CONSTRAINT "PK_meetings" PRIMARY KEY (id),
    CONSTRAINT "FK_meetings_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_meetings_format" CHECK (format IN ('meeting', 'class', 'broadcast')),
    CONSTRAINT "CK_meetings_access" CHECK (access IN ('everyone', 'invited')),
    CONSTRAINT "CK_meetings_quality" CHECK (quality IN ('saver', 'standard', 'high')),
    CONSTRAINT "CK_meetings_status" CHECK (status IN ('scheduled', 'live', 'ended', 'cancelled')),
    CONSTRAINT "CK_meetings_times" CHECK (ends_at > starts_at),
    CONSTRAINT "CK_meetings_remind" CHECK (remind_minutes BETWEEN 0 AND 1440)
);
CREATE INDEX IF NOT EXISTS "IX_meetings_branch" ON meetings (branch_id, starts_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS "IX_meetings_open" ON meetings (starts_at) WHERE status IN ('scheduled', 'live');
CREATE INDEX IF NOT EXISTS "IX_meetings_series" ON meetings (series_id) WHERE series_id IS NOT NULL;
-- This month's use, counted for the whole Cloudflare account.
CREATE INDEX IF NOT EXISTS "IX_meetings_used" ON meetings (started_at) INCLUDE (bytes_used) WHERE bytes_used > 0;

CREATE TABLE IF NOT EXISTS meeting_attendance (
    meeting_id text NOT NULL,
    user_id text NOT NULL,
    branch_id text NOT NULL,
    member_id text,
    name character varying(250) NOT NULL,
    joined_at timestamp with time zone NOT NULL,
    left_at timestamp with time zone NOT NULL,
    seconds integer NOT NULL,
    CONSTRAINT "PK_meeting_attendance" PRIMARY KEY (meeting_id, user_id),
    CONSTRAINT "FK_meeting_attendance_meetings_meeting_id" FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE,
    CONSTRAINT "FK_meeting_attendance_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_meeting_attendance_member" ON meeting_attendance (member_id) WHERE member_id IS NOT NULL;

-- Whether a list of targets reaches a student now. A student who joins a batch later is invited too.
CREATE OR REPLACE FUNCTION forge.targets_reach(p_targets text[], p_member_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $fn$
  SELECT 'all' = ANY (p_targets) OR ('student:' || p_member_id) = ANY (p_targets) OR EXISTS (
    SELECT 1 FROM forge.batch_members bm JOIN forge.batches b ON b.id = bm.batch_id
    WHERE bm.member_id = p_member_id AND bm.left_on IS NULL AND b.status <> 'archived'
      AND (('batch:' || b.id) = ANY (p_targets) OR ('style:' || b.style_id) = ANY (p_targets))
  );
$fn$;

-- "Thu 1 Jan, 6:30 pm" on the branch's clock.
CREATE OR REPLACE FUNCTION forge.meeting_time_text(p_at timestamp with time zone, p_zone text) RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $fn$ SELECT to_char(p_at AT TIME ZONE p_zone, 'Dy FMDD Mon, FMHH12:MI am'); $fn$;

-- One alert per device for the invited students, and for the hosts unless only some students are meant.
CREATE OR REPLACE FUNCTION forge.queue_meeting_push(p_meeting_id text, p_title text, p_body text, p_except_user text, p_member_ids text[]) RETURNS integer
LANGUAGE plpgsql SET search_path = ''
AS $fn$
DECLARE
  m record;
  v_count integer;
BEGIN
  SELECT * INTO m FROM forge.meetings WHERE id = p_meeting_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO forge.push_outbox (subscription_id, title, body, href, tag)
  SELECT s.id, left(p_title, 160), left(p_body, 400),
    CASE WHEN s.app = 'student' THEN '/app/#/live/' ELSE '/live/' END || m.id, left('live-' || m.id, 64)
  FROM forge.push_subscriptions s
  JOIN forge.users u ON u.id = s.user_id AND u.status = 'active'
  LEFT JOIN forge.members mb ON mb.id = u.member_id AND mb.branch_id = m.branch_id AND mb.status <> 'anonymized'
  WHERE u.id IS DISTINCT FROM p_except_user AND CASE
    WHEN s.app = 'student' THEN mb.id IS NOT NULL AND forge.targets_reach(m.targets, mb.id) AND (p_member_ids IS NULL OR mb.id = ANY (p_member_ids))
    ELSE p_member_ids IS NULL AND (u.id = m.host_id OR u.id = ANY (m.staff_ids)) END;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$fn$;

-- Queues the reminders that are due and closes classes nobody started. Called by the two-minute run,
-- which sends 12 alerts each time, so a class with many devices is queued a little earlier.
CREATE OR REPLACE FUNCTION forge.run_meeting_reminders(p_now timestamp with time zone DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SET search_path = ''
AS $fn$
DECLARE
  m record;
  v_made integer := 0;
BEGIN
  UPDATE forge.meetings SET status = 'ended', ended_at = ends_at, version = version + 1
    WHERE status = 'scheduled' AND ends_at < p_now - interval '2 hours' AND starts_at < p_now;
  FOR m IN
    SELECT mt.id, mt.title, mt.starts_at, b.time_zone FROM forge.meetings mt JOIN forge.branches b ON b.id = mt.branch_id
    WHERE mt.status = 'scheduled' AND mt.remind_minutes > 0 AND mt.reminder_sent_at IS NULL
      AND mt.starts_at > p_now AND mt.starts_at - make_interval(mins => mt.remind_minutes + 4) <= p_now
    ORDER BY mt.starts_at LIMIT 10 FOR UPDATE OF mt SKIP LOCKED
  LOOP
    UPDATE forge.meetings SET reminder_sent_at = p_now WHERE id = m.id;
    PERFORM forge.queue_meeting_push(m.id, m.title || ' starts soon', forge.meeting_time_text(m.starts_at, m.time_zone) || '. Tap to join.', NULL, NULL);
    v_made := v_made + 1;
  END LOOP;
  RETURN v_made;
END;
$fn$;

REVOKE ALL ON meetings, meeting_attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON meetings, meeting_attendance TO forge_runtime;
REVOKE ALL ON FUNCTION forge.targets_reach(text[], text), forge.meeting_time_text(timestamp with time zone, text),
  forge.queue_meeting_push(text, text, text, text, text[]), forge.run_meeting_reminders(timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION forge.targets_reach(text[], text), forge.meeting_time_text(timestamp with time zone, text),
  forge.queue_meeting_push(text, text, text, text, text[]), forge.run_meeting_reminders(timestamp with time zone) TO forge_runtime;

RESET search_path;
