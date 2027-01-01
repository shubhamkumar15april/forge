-- Phase 2: online payments (Razorpay payment links and autopay) and who took a payment at the desk.
SET search_path TO forge, extensions, public;

-- ---------- Payments: who took the money, a note, and what the gateway charged ----------
ALTER TABLE payments ADD COLUMN IF NOT EXISTS received_by_user_id text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS received_by_name character varying(200);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS note character varying(500);
-- Online payments only: how the student paid (upi, card, netbanking) and the gateway's charge including tax.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_method character varying(24);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_fee_minor bigint;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS "FK_payments_users_received_by_user_id";
ALTER TABLE payments ADD CONSTRAINT "FK_payments_users_received_by_user_id"
  FOREIGN KEY (received_by_user_id) REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS "CK_payments_gateway_fee";
ALTER TABLE payments ADD CONSTRAINT "CK_payments_gateway_fee" CHECK (gateway_fee_minor IS NULL OR gateway_fee_minor >= 0);

-- What the stock cost on the day it came in, so a later price change does not rewrite old costs.
ALTER TABLE inventory_movements ADD COLUMN IF NOT EXISTS unit_cost_minor bigint;

-- ---------- Gateway keys (per branch, encrypted by the server) ----------
ALTER TABLE provider_connectors ADD COLUMN IF NOT EXISTS key_id character varying(64);
ALTER TABLE provider_connectors ADD COLUMN IF NOT EXISTS key_secret_ciphertext text;
ALTER TABLE provider_connectors ADD COLUMN IF NOT EXISTS key_secret_mask character varying(32);

-- ---------- Payment links ----------
CREATE TABLE IF NOT EXISTS payment_links (
    -- Also sent to the gateway as our reference, so a payment can always be traced back (at most 40 characters).
    id character varying(40) NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    invoice_id text NOT NULL,
    provider character varying(32) NOT NULL,
    provider_ref character varying(64),
    short_url character varying(300),
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'creating',
    expires_at timestamp with time zone NOT NULL,
    payment_id text,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_payment_links" PRIMARY KEY (id),
    CONSTRAINT "FK_payment_links_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_links_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_links_invoices_invoice_id" FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE,
    CONSTRAINT "CK_payment_links_amount" CHECK (amount_minor > 0),
    CONSTRAINT "CK_payment_links_status" CHECK (status IN ('creating', 'created', 'paid', 'expired', 'cancelled', 'failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_payment_links_one_open" ON payment_links (invoice_id) WHERE status IN ('creating', 'created');
CREATE UNIQUE INDEX IF NOT EXISTS "IX_payment_links_provider_ref" ON payment_links (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS "IX_payment_links_branch" ON payment_links (branch_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS "IX_payment_links_member" ON payment_links (member_id);

-- ---------- Autopay ----------
CREATE TABLE IF NOT EXISTS autopay_mandates (
    id character varying(40) NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    plan_version_id text NOT NULL,
    provider character varying(32) NOT NULL,
    provider_ref character varying(64),
    short_url character varying(300),
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    -- creating, created (waiting for the student), active, pending (a charge failed), halted, paused, cancelled, completed, expired, failed
    status character varying(12) NOT NULL DEFAULT 'creating',
    next_charge_at timestamp with time zone,
    paid_count integer NOT NULL DEFAULT 0,
    last_event_at timestamp with time zone,
    last_error character varying(300),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_autopay_mandates" PRIMARY KEY (id),
    CONSTRAINT "FK_autopay_mandates_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_autopay_mandates_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_autopay_mandates_plan_versions_plan_version_id" FOREIGN KEY (plan_version_id) REFERENCES plan_versions (id) ON DELETE RESTRICT,
    CONSTRAINT "CK_autopay_mandates_status" CHECK (status IN
      ('creating', 'created', 'active', 'pending', 'halted', 'paused', 'cancelled', 'completed', 'expired', 'failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_autopay_mandates_one_live" ON autopay_mandates (member_id)
  WHERE status IN ('creating', 'created', 'active', 'pending', 'halted', 'paused');
CREATE UNIQUE INDEX IF NOT EXISTS "IX_autopay_mandates_provider_ref" ON autopay_mandates (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS "IX_autopay_mandates_branch" ON autopay_mandates (branch_id, created_at DESC, id DESC);

-- The gateway needs its own copy of a fee plan before autopay can use it. One per key and price.
CREATE TABLE IF NOT EXISTS gateway_plans (
    branch_id text NOT NULL,
    key_id character varying(64) NOT NULL,
    plan_version_id text NOT NULL,
    provider_ref character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_gateway_plans" PRIMARY KEY (branch_id, key_id, plan_version_id),
    CONSTRAINT "FK_gateway_plans_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_gateway_plans_plan_versions_plan_version_id" FOREIGN KEY (plan_version_id) REFERENCES plan_versions (id) ON DELETE CASCADE
);

REVOKE ALL ON payment_links, autopay_mandates, gateway_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_links, autopay_mandates, gateway_plans TO forge_runtime;

RESET search_path;
