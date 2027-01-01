-- Phase 2: notifications for staff (every payment, and one summary each night) and phone alerts for
-- staff and students. A branch chooses the time and what is sent in settings.key = 'notifications'.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS staff_notifications (
    id text NOT NULL,
    branch_id text NOT NULL,
    kind character varying(24) NOT NULL,
    title character varying(160) NOT NULL,
    body character varying(400),
    href character varying(200),
    member_id text,
    data jsonb NOT NULL DEFAULT '{}',
    -- Nightly summary only: the branch day it is for and the moment it covers up to.
    day date,
    covers_until timestamp with time zone,
    -- Whole milliseconds, because "older than this one" is asked with a JavaScript time.
    created_at timestamp with time zone NOT NULL DEFAULT date_trunc('milliseconds', now()),
    CONSTRAINT "PK_staff_notifications" PRIMARY KEY (id),
    CONSTRAINT "FK_staff_notifications_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_staff_notifications_kind" CHECK (kind IN ('payment', 'refund', 'autopay', 'daily_summary')),
    CONSTRAINT "CK_staff_notifications_day" CHECK ((kind = 'daily_summary') = (day IS NOT NULL AND covers_until IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "IX_staff_notifications_branch" ON staff_notifications (branch_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS "IX_staff_notifications_recent" ON staff_notifications (created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_staff_notifications_summary" ON staff_notifications (branch_id, day) WHERE kind = 'daily_summary';
CREATE INDEX IF NOT EXISTS "IX_staff_notifications_member" ON staff_notifications (member_id) WHERE member_id IS NOT NULL;

-- One line per person: everything up to this moment has been seen.
CREATE TABLE IF NOT EXISTS staff_notification_reads (
    user_id text NOT NULL,
    read_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_staff_notification_reads" PRIMARY KEY (user_id),
    CONSTRAINT "FK_staff_notification_reads_users_user_id" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- ---------- Alerts on a phone or computer (Web Push) ----------
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id text NOT NULL,
    user_id text NOT NULL,
    app character varying(8) NOT NULL,
    endpoint character varying(1000) NOT NULL,
    p256dh character varying(120) NOT NULL,
    auth character varying(40) NOT NULL,
    failures integer NOT NULL DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_push_subscriptions" PRIMARY KEY (id),
    CONSTRAINT "FK_push_subscriptions_users_user_id" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT "CK_push_subscriptions_app" CHECK (app IN ('staff', 'student'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_push_subscriptions_endpoint" ON push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS "IX_push_subscriptions_user" ON push_subscriptions (user_id, app);

-- Waiting alerts, one row per device. The Worker's two-minute run sends them, so saving a payment never waits for it.
CREATE TABLE IF NOT EXISTS push_outbox (
    id bigint GENERATED ALWAYS AS IDENTITY,
    subscription_id text NOT NULL,
    title character varying(160) NOT NULL,
    body character varying(400),
    href character varying(200),
    tag character varying(64) NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamp with time zone NOT NULL DEFAULT now(),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_push_outbox" PRIMARY KEY (id),
    CONSTRAINT "FK_push_outbox_push_subscriptions_subscription_id" FOREIGN KEY (subscription_id) REFERENCES push_subscriptions (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_push_outbox_due" ON push_outbox (next_attempt_at, id);

-- The server's own signing key for alerts, made on first use. The private part is encrypted by the server.
CREATE TABLE IF NOT EXISTS push_keys (
    id integer NOT NULL DEFAULT 1,
    public_key character varying(120) NOT NULL,
    private_key_ciphertext text NOT NULL,
    -- The academy's web address, which push services ask for so they can reach the sender.
    contact character varying(200) NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_push_keys" PRIMARY KEY (id),
    CONSTRAINT "CK_push_keys_one" CHECK (id = 1)
);

-- Who may read money notifications of a branch: the same people who may open Analytics there
-- (permission key reports.view, client/src/lib/access/permissions.ts).
CREATE OR REPLACE FUNCTION forge.reads_branch_reports(p_user_id text, p_branch_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM forge.users u
    LEFT JOIN forge.user_branches ub ON ub.user_id = u.id AND ub.branch_id = p_branch_id
    LEFT JOIN forge.staff_roles r ON r.id = ub.staff_role_id
    WHERE u.id = p_user_id AND u.status = 'active' AND (
      u.role = 'owner'
      OR (r.id IS NOT NULL AND u.role IN ('manager', 'reception') AND 'reports.view' = ANY (r.permissions))
      OR (ub.user_id IS NOT NULL AND r.id IS NULL AND u.role = 'manager'
          AND (u.section_access IS NULL OR 'reports' = ANY (u.section_access)))
    )
  );
$fn$;

-- Puts one alert per device in the outbox for everyone who may read the branch's money notifications.
CREATE OR REPLACE FUNCTION forge.queue_staff_push(p_branch_id text, p_title text, p_body text, p_href text, p_tag text) RETURNS void
LANGUAGE sql SET search_path = ''
AS $fn$
  INSERT INTO forge.push_outbox (subscription_id, title, body, href, tag)
  SELECT s.id, left(p_title, 160), left(p_body, 400), p_href, left(p_tag, 64)
  FROM forge.push_subscriptions s
  WHERE s.app = 'staff' AND forge.reads_branch_reports(s.user_id, p_branch_id);
$fn$;

-- An amount as people write it: "₹1,20,500" in rupees, "USD 1,205.50" otherwise.
CREATE OR REPLACE FUNCTION forge.money_text(p_minor bigint, p_currency text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $fn$
  SELECT CASE WHEN p_minor < 0 THEN '-' ELSE '' END
    || CASE WHEN p_currency = 'INR' THEN '₹' ELSE p_currency || ' ' END
    || to_char(abs(p_minor) / 100.0,
      CASE WHEN p_currency = 'INR' THEN 'FM99,99,99,99,99,990' ELSE 'FM9,999,999,999,990' END
      || CASE WHEN p_minor % 100 = 0 THEN '' ELSE '.00' END);
$fn$;

-- Tells staff and the student about one payment. Called in the same transaction that saves the payment,
-- so there is never a payment without its notification or the other way round.
CREATE OR REPLACE FUNCTION forge.notify_payment(p_payment_id text) RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $fn$
DECLARE
  p record;
  v_settings jsonb;
  v_title text;
  v_body text;
  v_due bigint;
BEGIN
  SELECT pay.*, trim(m.first_name || ' ' || m.last_name) AS member_name INTO p
  FROM forge.payments pay JOIN forge.members m ON m.id = pay.member_id WHERE pay.id = p_payment_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT s.value INTO v_settings FROM forge.settings s WHERE s.branch_id = p.branch_id AND s.key = 'notifications';
  v_title := forge.money_text(p.amount_minor, p.currency) || ' from ' || p.member_name;
  v_body := CASE p.method WHEN 'cash' THEN 'Cash' WHEN 'upi_manual' THEN 'UPI' WHEN 'card_manual' THEN 'Card'
      WHEN 'bank_transfer' THEN 'Bank transfer' WHEN 'razorpay' THEN 'Online' ELSE 'Other' END
    || CASE WHEN p.gateway_method IS NOT NULL THEN ' (' || CASE WHEN p.gateway_method IN ('upi', 'emi') THEN upper(p.gateway_method) ELSE replace(p.gateway_method, '_', ' ') END || ')' ELSE '' END
    || CASE WHEN p.received_by_name IS NOT NULL THEN ', taken by ' || p.received_by_name ELSE '' END
    || CASE WHEN p.note IS NOT NULL THEN '. ' || p.note ELSE '' END;
  INSERT INTO forge.staff_notifications (id, branch_id, kind, title, body, href, member_id, data)
  VALUES ('ntf_' || replace(gen_random_uuid()::text, '-', ''), p.branch_id, 'payment', left(v_title, 160), left(v_body, 400),
    '/billing/payments/' || p.id, p.member_id, jsonb_build_object('paymentId', p.id));
  IF coalesce((v_settings ->> 'staffPayments')::boolean, true) THEN
    PERFORM forge.queue_staff_push(p.branch_id, v_title, v_body, '/billing/payments/' || p.id, 'payment-' || p.id);
  END IF;
  IF coalesce((v_settings ->> 'studentPayments')::boolean, true) THEN
    SELECT coalesce(sum(i.total_minor - coalesce((SELECT sum(a.amount_minor) FROM forge.payment_allocations a WHERE a.invoice_id = i.id), 0)), 0)
      INTO v_due FROM forge.invoices i
      WHERE i.branch_id = p.branch_id AND i.member_id = p.member_id AND i.currency = p.currency AND i.status IN ('open', 'partially_paid');
    INSERT INTO forge.push_outbox (subscription_id, title, body, href, tag)
    SELECT s.id, 'Payment received: ' || forge.money_text(p.amount_minor, p.currency),
      CASE WHEN v_due > 0 THEN forge.money_text(v_due, p.currency) || ' still to pay.' ELSE 'Thank you! Nothing more to pay.' END,
      '/app/#/fees', left('payment-' || p.id, 64)
    FROM forge.push_subscriptions s JOIN forge.users u ON u.id = s.user_id
    WHERE s.app = 'student' AND u.member_id = p.member_id AND u.status = 'active';
  END IF;
END;
$fn$;

-- Writes tonight's summary for every branch whose chosen time has passed. Safe to call as often as
-- wanted: a branch gets one per day. It covers everything since the previous summary, so money that
-- arrives after tonight's summary is in tomorrow's.
CREATE OR REPLACE FUNCTION forge.create_daily_summaries(p_now timestamp with time zone DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SET search_path = ''
AS $fn$
DECLARE
  b record;
  v_from timestamptz;
  -- A minute back, so a payment still being saved right now is counted tomorrow instead of never.
  v_to timestamptz := p_now - interval '1 minute';
  v_data jsonb;
  v_title text;
  v_body text;
  v_made integer := 0;
  v_collected bigint;
  v_refunded bigint;
  v_expenses bigint;
  v_stock bigint;
  v_fees bigint;
  v_count integer;
  v_net bigint;
  v_month_start timestamptz;
  v_id text;
BEGIN
  FOR b IN
    SELECT br.id, br.name, br.currency, br.time_zone, (p_now AT TIME ZONE br.time_zone)::date AS today
    FROM forge.branches br
    LEFT JOIN forge.settings s ON s.branch_id = br.id AND s.key = 'notifications'
    WHERE coalesce((s.value ->> 'dailySummary')::boolean, true)
      AND (p_now AT TIME ZONE br.time_zone)::time >= coalesce(s.value ->> 'dailySummaryTime', '21:30')::time
      AND NOT EXISTS (SELECT 1 FROM forge.staff_notifications n
        WHERE n.branch_id = br.id AND n.kind = 'daily_summary' AND n.day = (p_now AT TIME ZONE br.time_zone)::date)
  LOOP
    SELECT max(n.covers_until) INTO v_from FROM forge.staff_notifications n WHERE n.branch_id = b.id AND n.kind = 'daily_summary';
    -- First summary, or the first after they were switched off for a while: today only.
    IF v_from IS NULL OR v_from < p_now - interval '49 hours' THEN
      v_from := b.today::timestamp AT TIME ZONE b.time_zone;
    END IF;
    v_month_start := date_trunc('month', b.today::timestamp) AT TIME ZONE b.time_zone;

    SELECT coalesce(sum(p.amount_minor), 0), count(*), coalesce(sum(p.gateway_fee_minor), 0) INTO v_collected, v_count, v_fees
    FROM forge.payments p WHERE p.branch_id = b.id AND p.currency = b.currency AND p.created_at > v_from AND p.created_at <= v_to;
    SELECT coalesce(sum(r.amount_minor), 0) INTO v_refunded
    FROM forge.refunds r WHERE r.branch_id = b.id AND r.created_at > v_from AND r.created_at <= v_to;
    SELECT coalesce(sum(e.amount_minor), 0) INTO v_expenses
    FROM forge.expenses e WHERE e.branch_id = b.id AND e.currency = b.currency AND e.created_at > v_from AND e.created_at <= v_to;
    SELECT coalesce(sum(m.delta * coalesce(m.unit_cost_minor, i.unit_cost_minor)), 0) INTO v_stock
    FROM forge.inventory_movements m JOIN forge.inventory_items i ON i.id = m.item_id
    WHERE m.branch_id = b.id AND m.reason = 'received' AND m.delta > 0 AND i.currency = b.currency
      AND m.created_at > v_from AND m.created_at <= v_to;
    v_net := v_collected - v_refunded - v_expenses - v_stock - v_fees;

    SELECT jsonb_build_object(
      'branchName', b.name, 'currency', b.currency, 'from', v_from, 'to', v_to,
      'collectedMinor', v_collected, 'paymentCount', v_count, 'refundedMinor', v_refunded,
      'expensesMinor', v_expenses, 'stockMinor', v_stock, 'gatewayFeesMinor', v_fees, 'netMinor', v_net,
      'byMethod', coalesce((SELECT jsonb_agg(t ORDER BY t."amountMinor" DESC) FROM (
        SELECT p.method, sum(p.amount_minor) AS "amountMinor", count(*) AS count FROM forge.payments p
        WHERE p.branch_id = b.id AND p.currency = b.currency AND p.created_at > v_from AND p.created_at <= v_to GROUP BY p.method) t), '[]'),
      'byPerson', coalesce((SELECT jsonb_agg(t ORDER BY t."amountMinor" DESC) FROM (
        SELECT p.received_by_name AS name, sum(p.amount_minor) AS "amountMinor",
          coalesce(sum(p.amount_minor) FILTER (WHERE p.method = 'cash'), 0) AS "cashMinor", count(*) AS count FROM forge.payments p
        WHERE p.branch_id = b.id AND p.currency = b.currency AND p.received_by_name IS NOT NULL AND p.created_at > v_from AND p.created_at <= v_to
        GROUP BY p.received_by_name) t), '[]'),
      'payments', coalesce((SELECT jsonb_agg(t ORDER BY t.at DESC) FROM (
        SELECT p.id, p.member_id AS "memberId", trim(m.first_name || ' ' || m.last_name) AS "memberName", p.amount_minor AS "amountMinor",
          p.method, p.received_by_name AS "receivedBy", p.note, p.created_at AS at
        FROM forge.payments p JOIN forge.members m ON m.id = p.member_id
        WHERE p.branch_id = b.id AND p.currency = b.currency AND p.created_at > v_from AND p.created_at <= v_to
        ORDER BY p.created_at DESC LIMIT 100) t), '[]'),
      'expenses', coalesce((SELECT jsonb_agg(t ORDER BY t."amountMinor" DESC) FROM (
        SELECT e.category, sum(e.amount_minor) AS "amountMinor" FROM forge.expenses e
        WHERE e.branch_id = b.id AND e.currency = b.currency AND e.created_at > v_from AND e.created_at <= v_to
        GROUP BY e.category HAVING sum(e.amount_minor) <> 0 LIMIT 20) t), '[]'),
      'stock', coalesce((SELECT jsonb_agg(t ORDER BY t."amountMinor" DESC) FROM (
        SELECT i.name, sum(m.delta) AS quantity, sum(m.delta * coalesce(m.unit_cost_minor, i.unit_cost_minor)) AS "amountMinor"
        FROM forge.inventory_movements m JOIN forge.inventory_items i ON i.id = m.item_id
        WHERE m.branch_id = b.id AND m.reason = 'received' AND m.delta > 0 AND i.currency = b.currency
          AND m.created_at > v_from AND m.created_at <= v_to
        GROUP BY i.name LIMIT 20) t), '[]'),
      'monthCollectedMinor', (SELECT coalesce(sum(p.amount_minor), 0) FROM forge.payments p
        WHERE p.branch_id = b.id AND p.currency = b.currency AND p.received_at >= v_month_start AND p.received_at <= v_to),
      'monthSpentMinor', (SELECT coalesce(sum(e.amount_minor), 0) FROM forge.expenses e
        WHERE e.branch_id = b.id AND e.currency = b.currency AND e.expense_date BETWEEN date_trunc('month', b.today::timestamp)::date AND b.today)
        + (SELECT coalesce(sum(m.delta * coalesce(m.unit_cost_minor, i.unit_cost_minor)), 0)
          FROM forge.inventory_movements m JOIN forge.inventory_items i ON i.id = m.item_id
          WHERE m.branch_id = b.id AND m.reason = 'received' AND m.delta > 0 AND i.currency = b.currency
            AND m.created_at >= v_month_start AND m.created_at <= v_to),
      'overdueMinor', due.amount, 'overdueStudents', due.students,
      'checkIns', (SELECT count(*) FROM forge.attendance a WHERE a.branch_id = b.id AND a.gym_day = b.today),
      'newStudents', (SELECT count(*) FROM forge.members m WHERE m.branch_id = b.id AND m.status <> 'anonymized' AND m.created_at > v_from AND m.created_at <= v_to)
    ) INTO v_data
    FROM (
      SELECT coalesce(sum(i.total_minor - coalesce(a.paid, 0)), 0) AS amount, count(DISTINCT i.member_id) AS students
      FROM forge.invoices i
      LEFT JOIN LATERAL (SELECT sum(pa.amount_minor) AS paid FROM forge.payment_allocations pa WHERE pa.invoice_id = i.id) a ON true
      WHERE i.branch_id = b.id AND i.status IN ('open', 'partially_paid') AND i.currency = b.currency AND i.due_date < b.today
        AND i.total_minor > coalesce(a.paid, 0)
    ) due;

    v_title := CASE WHEN v_count = 0 THEN 'Daily summary: no payments'
      ELSE 'Daily summary: ' || forge.money_text(v_collected, b.currency) || ' collected' END;
    v_body := b.name || ': ' || v_count || CASE WHEN v_count = 1 THEN ' payment, ' ELSE ' payments, ' END
      || forge.money_text(v_expenses + v_stock + v_fees, b.currency) || ' spent, '
      || CASE WHEN v_refunded > 0 THEN forge.money_text(v_refunded, b.currency) || ' refunded, ' ELSE '' END
      || forge.money_text(v_net, b.currency) || ' left.';
    v_id := 'ntf_' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO forge.staff_notifications (id, branch_id, kind, title, body, href, data, day, covers_until, created_at)
    VALUES (v_id, b.id, 'daily_summary', v_title, v_body, '/notifications?open=' || v_id, v_data, b.today, v_to, date_trunc('milliseconds', p_now))
    ON CONFLICT (branch_id, day) WHERE kind = 'daily_summary' DO NOTHING;
    IF FOUND THEN
      PERFORM forge.queue_staff_push(b.id, v_title, v_body, '/notifications?open=' || v_id, 'summary-' || b.id);
      v_made := v_made + 1;
    END IF;
  END LOOP;
  IF v_made > 0 THEN
    DELETE FROM forge.staff_notifications WHERE created_at < p_now - interval '180 days';
    DELETE FROM forge.push_outbox WHERE created_at < p_now - interval '1 day';
  END IF;
  RETURN v_made;
END;
$fn$;

REVOKE ALL ON staff_notifications, staff_notification_reads, push_subscriptions, push_outbox, push_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_notifications, staff_notification_reads, push_subscriptions, push_outbox, push_keys TO forge_runtime;
REVOKE ALL ON FUNCTION forge.reads_branch_reports(text, text), forge.queue_staff_push(text, text, text, text, text),
  forge.money_text(bigint, text), forge.notify_payment(text), forge.create_daily_summaries(timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION forge.reads_branch_reports(text, text), forge.queue_staff_push(text, text, text, text, text),
  forge.money_text(bigint, text), forge.notify_payment(text), forge.create_daily_summaries(timestamp with time zone) TO forge_runtime;

RESET search_path;
