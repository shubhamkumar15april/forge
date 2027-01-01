-- Phase 2: analytics. The analytics page reads these small daily totals, never the full history.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS analytics_daily (
    branch_id text NOT NULL,
    day date NOT NULL,
    collected_minor bigint NOT NULL DEFAULT 0,
    online_minor bigint NOT NULL DEFAULT 0,
    refunded_minor bigint NOT NULL DEFAULT 0,
    -- Fees that fell due this day, and how much of them is paid by now.
    due_minor bigint NOT NULL DEFAULT 0,
    due_paid_minor bigint NOT NULL DEFAULT 0,
    spent_minor bigint NOT NULL DEFAULT 0,
    new_students integer NOT NULL DEFAULT 0,
    active_students integer NOT NULL DEFAULT 0,
    -- Enrolments whose last day this was, and how many of those continued within 14 days.
    ended integer NOT NULL DEFAULT 0,
    ended_renewed integer NOT NULL DEFAULT 0,
    -- Leads added this day, and how many of them have joined by now.
    leads integer NOT NULL DEFAULT 0,
    leads_won integer NOT NULL DEFAULT 0,
    CONSTRAINT "PK_analytics_daily" PRIMARY KEY (branch_id, day),
    CONSTRAINT "FK_analytics_daily_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Money received per batch. A student in several batches counts in each by an equal share, so the parts add up.
CREATE TABLE IF NOT EXISTS analytics_batch_daily (
    branch_id text NOT NULL,
    day date NOT NULL,
    -- Empty when the student was in no batch.
    batch_id text NOT NULL,
    collected_minor numeric(20, 2) NOT NULL,
    CONSTRAINT "PK_analytics_batch_daily" PRIMARY KEY (branch_id, day, batch_id),
    CONSTRAINT "FK_analytics_batch_daily_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS analytics_hourly (
    branch_id text NOT NULL,
    day date NOT NULL,
    hour smallint NOT NULL,
    check_ins integer NOT NULL,
    CONSTRAINT "PK_analytics_hourly" PRIMARY KEY (branch_id, day, hour),
    CONSTRAINT "FK_analytics_hourly_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Rebuilds the totals of one branch for a range of days. Safe to repeat.
CREATE OR REPLACE FUNCTION forge.refresh_analytics(p_branch text, p_from date, p_to date) RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $fn$
DECLARE
  b record;
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  SELECT id, currency, time_zone INTO b FROM forge.branches WHERE id = p_branch;
  IF NOT FOUND THEN RETURN; END IF;
  -- One rebuild per branch at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('analytics:' || p_branch, 0));
  v_start := p_from::timestamp AT TIME ZONE b.time_zone;
  v_end := (p_to + 1)::timestamp AT TIME ZONE b.time_zone;

  INSERT INTO forge.analytics_daily AS a (branch_id, day, collected_minor, online_minor, refunded_minor, due_minor, due_paid_minor, spent_minor,
    new_students, active_students, ended, ended_renewed, leads, leads_won)
  SELECT p_branch, d.day, coalesce(pay.total, 0), coalesce(pay.online, 0), coalesce(ref.total, 0), coalesce(inv.due, 0), coalesce(inv.paid, 0),
    coalesce(ex.total, 0) + coalesce(st.total, 0), coalesce(ms.n, 0), coalesce(act.n, 0), coalesce(en.n, 0), coalesce(en.renewed, 0),
    coalesce(ld.n, 0), coalesce(ld.won, 0)
  FROM (SELECT g::date AS day FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) d
  LEFT JOIN (SELECT (p.received_at AT TIME ZONE b.time_zone)::date AS day, sum(p.amount_minor) AS total,
      sum(p.amount_minor) FILTER (WHERE p.method = 'razorpay') AS online
    FROM forge.payments p WHERE p.branch_id = p_branch AND p.currency = b.currency AND p.received_at >= v_start AND p.received_at < v_end GROUP BY 1) pay ON pay.day = d.day
  LEFT JOIN (SELECT (r.created_at AT TIME ZONE b.time_zone)::date AS day, sum(r.amount_minor) AS total
    FROM forge.refunds r WHERE r.branch_id = p_branch AND r.created_at >= v_start AND r.created_at < v_end GROUP BY 1) ref ON ref.day = d.day
  LEFT JOIN (SELECT i.due_date AS day, sum(i.total_minor) AS due,
      sum(coalesce((SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.invoice_id = i.id), 0)) AS paid
    FROM forge.invoices i WHERE i.branch_id = p_branch AND i.currency = b.currency AND i.status <> 'void' AND i.due_date BETWEEN p_from AND p_to GROUP BY 1) inv ON inv.day = d.day
  LEFT JOIN (SELECT e.expense_date AS day, sum(e.amount_minor) AS total
    FROM forge.expenses e WHERE e.branch_id = p_branch AND e.currency = b.currency AND e.expense_date BETWEEN p_from AND p_to GROUP BY 1) ex ON ex.day = d.day
  LEFT JOIN (SELECT (m.created_at AT TIME ZONE b.time_zone)::date AS day, sum(m.delta * coalesce(m.unit_cost_minor, it.unit_cost_minor)) AS total
    FROM forge.inventory_movements m JOIN forge.inventory_items it ON it.id = m.item_id
    WHERE m.branch_id = p_branch AND it.currency = b.currency AND m.reason = 'received' AND m.delta > 0 AND m.created_at >= v_start AND m.created_at < v_end GROUP BY 1) st ON st.day = d.day
  LEFT JOIN (SELECT (m.created_at AT TIME ZONE b.time_zone)::date AS day, count(*) AS n
    FROM forge.members m WHERE m.branch_id = p_branch AND m.created_at >= v_start AND m.created_at < v_end GROUP BY 1) ms ON ms.day = d.day
  LEFT JOIN LATERAL (SELECT count(DISTINCT s.member_id) AS n FROM forge.memberships s
    WHERE s.branch_id = p_branch AND s.status NOT IN ('cancelled', 'scheduled') AND s.start_date <= d.day AND s.end_date >= d.day) act ON true
  LEFT JOIN (SELECT s.end_date AS day, count(*) AS n, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM forge.memberships x
        WHERE x.member_id = s.member_id AND x.id <> s.id AND x.status <> 'cancelled' AND x.start_date > s.end_date AND x.start_date <= s.end_date + 14)) AS renewed
    FROM forge.memberships s WHERE s.branch_id = p_branch AND s.status <> 'cancelled' AND s.end_date BETWEEN p_from AND p_to GROUP BY 1) en ON en.day = d.day
  LEFT JOIN (SELECT (l.created_at AT TIME ZONE b.time_zone)::date AS day, count(*) AS n, count(*) FILTER (WHERE l.stage = 'won') AS won
    FROM forge.leads l WHERE l.branch_id = p_branch AND l.created_at >= v_start AND l.created_at < v_end GROUP BY 1) ld ON ld.day = d.day
  ON CONFLICT (branch_id, day) DO UPDATE SET collected_minor = excluded.collected_minor, online_minor = excluded.online_minor,
    refunded_minor = excluded.refunded_minor, due_minor = excluded.due_minor, due_paid_minor = excluded.due_paid_minor, spent_minor = excluded.spent_minor,
    new_students = excluded.new_students, active_students = excluded.active_students, ended = excluded.ended, ended_renewed = excluded.ended_renewed,
    leads = excluded.leads, leads_won = excluded.leads_won;

  DELETE FROM forge.analytics_batch_daily WHERE branch_id = p_branch AND day BETWEEN p_from AND p_to;
  INSERT INTO forge.analytics_batch_daily (branch_id, day, batch_id, collected_minor)
  SELECT p_branch, t.day, coalesce(bm.batch_id, ''), sum(t.amount_minor / greatest(bm.batches, 1)::numeric)
  FROM (SELECT p.member_id, (p.received_at AT TIME ZONE b.time_zone)::date AS day, p.amount_minor FROM forge.payments p
    WHERE p.branch_id = p_branch AND p.currency = b.currency AND p.received_at >= v_start AND p.received_at < v_end) t
  LEFT JOIN LATERAL (SELECT x.batch_id, count(*) OVER () AS batches FROM forge.batch_members x
    WHERE x.member_id = t.member_id AND x.branch_id = p_branch AND (x.left_on IS NULL OR x.left_on >= t.day)) bm ON true
  GROUP BY t.day, coalesce(bm.batch_id, '');

  DELETE FROM forge.analytics_hourly WHERE branch_id = p_branch AND day BETWEEN p_from AND p_to;
  INSERT INTO forge.analytics_hourly (branch_id, day, hour, check_ins)
  SELECT p_branch, a.gym_day, extract(hour FROM a.checked_in_at AT TIME ZONE b.time_zone)::smallint, count(*)
  FROM forge.attendance a WHERE a.branch_id = p_branch AND a.gym_day BETWEEN p_from AND p_to GROUP BY 2, 3;
END;
$fn$;

-- Run by the database's own scheduler. Recent days change all the time; older ones only through late payments, renewals and leads.
CREATE OR REPLACE FUNCTION forge.refresh_all_analytics(p_days integer) RETURNS void
LANGUAGE sql SET search_path = ''
AS $fn$
  SELECT forge.refresh_analytics(b.id, (now() AT TIME ZONE b.time_zone)::date - p_days, (now() AT TIME ZONE b.time_zone)::date) FROM forge.branches b ORDER BY b.id;
$fn$;

REVOKE ALL ON analytics_daily, analytics_batch_daily, analytics_hourly FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics_daily, analytics_batch_daily, analytics_hourly TO forge_runtime;
REVOKE ALL ON FUNCTION forge.refresh_analytics(text, date, date), forge.refresh_all_analytics(integer) FROM PUBLIC, anon, authenticated;

-- Fill in the last two years once.
SELECT forge.refresh_all_analytics(730);

DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('forge-analytics-recent', '7,37 * * * *', 'SELECT forge.refresh_all_analytics(2)');
    PERFORM cron.schedule('forge-analytics-nightly', '20 20 * * *', 'SELECT forge.refresh_all_analytics(120)');
  END IF;
END $do$;

RESET search_path;
