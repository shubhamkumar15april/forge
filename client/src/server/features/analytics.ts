import "server-only";
import { choice, queryKeys } from "../api/input";
import { identify, type Context, type Route } from "../api/context";
import { management } from "../domain/access";
import { addDays, gymDay } from "../domain/dates";
import { can } from "@/lib/access/permissions";
import type { Analytics } from "@/lib/analytics";
import { branch } from "./branches";

/*
 * Analytics reads the daily totals that the database keeps (`forge.refresh_analytics`, every half
 * hour), so even a year is a few hundred small rows added up inside Postgres. One query per view.
 */
const PERIODS = { "30d": { days: 30, step: "day" }, "90d": { days: 91, step: "week" }, "12m": { days: 365, step: "month" } } as const;

// $1 branch, $2 first day, $3 last day, $4 first day of the period before, $5 step, $6 money allowed
const sql = `
  WITH d AS MATERIALIZED (SELECT * FROM forge.analytics_daily WHERE branch_id=$1 AND day BETWEEN $4::date AND $3::date),
  totals AS (SELECT day>=$2::date AS now,sum(collected_minor)::float8 AS collected,sum(online_minor)::float8 AS online,sum(refunded_minor)::float8 AS refunded,
      sum(due_minor)::float8 AS due,sum(due_paid_minor)::float8 AS "duePaid",sum(spent_minor)::float8 AS spent,sum(new_students)::int AS "newStudents",
      sum(ended) FILTER (WHERE day<$3::date)::int AS ended,sum(ended_renewed) FILTER (WHERE day<$3::date)::int AS renewed,sum(leads)::int AS leads,sum(leads_won)::int AS joined
    FROM d GROUP BY 1),
  batches AS (SELECT a.batch_id,sum(a.collected_minor)::float8 AS amount FROM forge.analytics_batch_daily a
    WHERE a.branch_id=$1 AND a.day BETWEEN $2::date AND $3::date AND $6::bool GROUP BY 1)
  SELECT (SELECT to_jsonb(t)-'now' FROM totals t WHERE t.now) AS totals,(SELECT to_jsonb(t)-'now' FROM totals t WHERE NOT t.now) AS before,
    (SELECT active_students FROM d ORDER BY day DESC LIMIT 1) AS "activeStudents",
    (SELECT active_students FROM d WHERE day<$2::date ORDER BY day DESC LIMIT 1) AS "activeBefore",
    coalesce((SELECT jsonb_agg(t ORDER BY t.start) FROM (SELECT greatest(date_trunc($5,day::timestamp)::date,$2::date) AS start,
        sum(collected_minor)::float8 AS collected,sum(spent_minor)::float8 AS spent,sum(due_minor)::float8 AS due,sum(due_paid_minor)::float8 AS "duePaid",
        (array_agg(active_students ORDER BY day DESC))[1] AS active
      FROM d WHERE day>=$2::date GROUP BY date_trunc($5,day::timestamp)) t),'[]') AS series,
    coalesce((SELECT jsonb_agg(t ORDER BY t.amount DESC,t.name) FROM (SELECT coalesce(b.name,'No batch') AS name,x.amount FROM batches x LEFT JOIN forge.batches b ON b.id=x.batch_id
      ORDER BY x.amount DESC LIMIT 12) t),'[]') AS "byBatch",
    coalesce((SELECT jsonb_agg(t ORDER BY t.amount DESC,t.name) FROM (SELECT coalesce(s.name,'No batch') AS name,sum(x.amount) AS amount FROM batches x
      LEFT JOIN forge.batches b ON b.id=x.batch_id LEFT JOIN forge.dance_styles s ON s.id=b.style_id GROUP BY 1 ORDER BY 2 DESC LIMIT 12) t),'[]') AS "byStyle",
    coalesce((SELECT jsonb_agg(t) FROM (SELECT extract(isodow FROM day)::int AS weekday,hour,sum(check_ins)::int AS count FROM forge.analytics_hourly
      WHERE branch_id=$1 AND day BETWEEN $2::date AND $3::date GROUP BY 1,2) t),'[]') AS hours,
    CASE WHEN $6::bool THEN (SELECT jsonb_build_object('amount',coalesce(sum(x.left),0)::float8,'students',count(DISTINCT x.member_id)::int) FROM (
      SELECT i.member_id,i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0) AS left
      FROM forge.invoices i WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.due_date<$3::date) x) END AS overdue`;

const branchSql = `
  SELECT b.id,b.name,b.currency,coalesce(sum(a.collected_minor),0)::float8 AS collected,coalesce(sum(a.spent_minor),0)::float8 AS spent,
    coalesce((array_agg(a.active_students ORDER BY a.day DESC))[1],0) AS active
  FROM forge.branches b LEFT JOIN forge.analytics_daily a ON a.branch_id=b.id AND a.day BETWEEN $1::date AND $2::date
  GROUP BY b.id ORDER BY collected DESC,b.name LIMIT 50`;

async function analytics(context: Context): Promise<Analytics> {
  queryKeys(context, ["period"]);
  const a = identify(context);
  const b = await branch(context);
  const period = choice(context.query.get("period") || "30d", "period", Object.keys(PERIODS) as (keyof typeof PERIODS)[]);
  const { days, step } = PERIODS[period];
  const toDay = gymDay(b.timeZone);
  const fromDay = addDays(toDay, 1 - days);
  const money = can(a, "billing.view");
  const row = await context.db.one<Pick<Analytics, "totals" | "before" | "activeStudents" | "activeBefore" | "series" | "byBatch" | "byStyle" | "hours" | "overdue">>(
    sql, [b.id, fromDay, toDay, addDays(fromDay, -days), step, money]);
  // Comparing branches is the super admin's view.
  const branches = a.role === "owner" ? await context.db.rows<NonNullable<Analytics["branches"]>[number]>(branchSql, [fromDay, toDay]) : null;
  const view = { period, step, fromDay, toDay, currency: b.currency, money, ...row!, branches: branches && branches.length > 1 ? branches : null };
  return money ? view : withoutMoney(view);
}

/** Staff who may not see payments still get attendance, renewals and leads. */
function withoutMoney(view: Analytics): Analytics {
  const hide = (t: Analytics["totals"]) => t && { ...t, collected: 0, online: 0, refunded: 0, due: 0, duePaid: 0, spent: 0 };
  return { ...view, totals: hide(view.totals), before: hide(view.before), series: view.series.map((s) => ({ ...s, collected: 0, spent: 0, due: 0, duePaid: 0 })) };
}

export const analyticsRoutes: Route[] = [{ method: "GET", path: "/insights/analytics", access: management, handler: analytics }];
