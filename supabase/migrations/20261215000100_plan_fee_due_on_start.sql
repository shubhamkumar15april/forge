-- Plan fees are now due on the day the plan starts (or the day they were invoiced, for a
-- backdated start). Before this, enrolment and renewal invoices were due 7 days after
-- invoicing, so the door's fee-overdue grace started a week late and unpaid students kept
-- getting in.
--
-- Move unpaid plan invoices that still carry the old 7-day due date. Only open and
-- partially paid invoices linked to a plan are touched, and only when their due date is
-- later than the new rule. TR_invoices_access re-checks each affected student on the next
-- scheduler run, so the door picks this up within a few minutes.
SET search_path TO forge, extensions, public;

UPDATE invoices i
SET due_date = greatest(i.issue_date, ms.start_date),
    version = i.version + 1
FROM memberships ms
WHERE ms.id = i.membership_id
  AND ms.branch_id = i.branch_id
  AND i.status IN ('open', 'partially_paid')
  AND i.due_date > greatest(i.issue_date, ms.start_date);
