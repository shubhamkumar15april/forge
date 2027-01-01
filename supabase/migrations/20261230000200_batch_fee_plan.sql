-- A batch may carry its own fee: the fee plan its students are billed on.
SET search_path TO forge, extensions, public;

ALTER TABLE batches ADD COLUMN IF NOT EXISTS plan_id text
    CONSTRAINT "FK_batches_plans_plan_id" REFERENCES plans (id) ON DELETE SET NULL;

RESET search_path;
