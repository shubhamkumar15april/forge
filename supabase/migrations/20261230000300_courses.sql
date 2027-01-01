-- Phase 6: courses with video lessons, coupons, buying in the student app and offline viewing.
-- Only adds tables, so the version that is already live keeps working.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS courses (
    id text NOT NULL,
    branch_id text NOT NULL,
    title character varying(120) NOT NULL,
    summary character varying(4000),
    image_ref character varying(600),
    background character varying(20) NOT NULL DEFAULT 'brand',
    price_minor bigint NOT NULL DEFAULT 0,
    currency character varying(3) NOT NULL,
    -- How long a buyer may watch. NULL: for as long as the academy keeps the course.
    access_days integer,
    -- draft: nobody new sees it. Students who already have it keep it.
    status character varying(12) NOT NULL DEFAULT 'draft',
    sort_order integer NOT NULL DEFAULT 0,
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_courses" PRIMARY KEY (id),
    CONSTRAINT "FK_courses_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_courses_price" CHECK (price_minor >= 0),
    CONSTRAINT "CK_courses_access_days" CHECK (access_days IS NULL OR access_days BETWEEN 1 AND 3650),
    CONSTRAINT "CK_courses_status" CHECK (status IN ('draft', 'published'))
);
CREATE INDEX IF NOT EXISTS "IX_courses_branch" ON courses (branch_id, sort_order, created_at DESC);

-- A video is cut into short pieces and encrypted on the admin's device. R2 holds only encrypted
-- pieces (course/<branch>/<video>/<n>); the key is here, encrypted once more with the server's secret.
CREATE TABLE IF NOT EXISTS course_videos (
    id text NOT NULL,
    branch_id text NOT NULL,
    -- uploading, ready, or removed (its files still have to be deleted from R2)
    status character varying(12) NOT NULL DEFAULT 'uploading',
    hd boolean NOT NULL,
    key_ciphertext text NOT NULL,
    mime character varying(120),
    -- The MP4 header every player needs first, as base64.
    init text,
    -- [[start in ms, encrypted bytes], ...]
    pieces jsonb NOT NULL DEFAULT '[]',
    seconds integer NOT NULL DEFAULT 0,
    -- Planned size while uploading, real size once ready.
    bytes bigint NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_videos" PRIMARY KEY (id),
    CONSTRAINT "FK_course_videos_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_course_videos_status" CHECK (status IN ('uploading', 'ready', 'removed')),
    CONSTRAINT "CK_course_videos_bytes" CHECK (bytes >= 0)
);

CREATE TABLE IF NOT EXISTS course_lessons (
    id text NOT NULL,
    course_id text NOT NULL,
    branch_id text NOT NULL,
    section character varying(80),
    title character varying(120) NOT NULL,
    notes character varying(2000),
    -- Anyone may watch it before buying.
    preview boolean NOT NULL DEFAULT false,
    video_id text,
    sort_order integer NOT NULL DEFAULT 0,
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_lessons" PRIMARY KEY (id),
    CONSTRAINT "FK_course_lessons_courses_course_id" FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_lessons_course_videos_video_id" FOREIGN KEY (video_id) REFERENCES course_videos (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "IX_course_lessons_course" ON course_lessons (course_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_lessons_video" ON course_lessons (video_id) WHERE video_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS course_coupons (
    id text NOT NULL,
    branch_id text NOT NULL,
    code character varying(24) NOT NULL,
    -- NULL: every course.
    course_id text,
    -- Exactly one of these two.
    percent_off integer,
    amount_off_minor bigint,
    starts_at timestamp with time zone NOT NULL DEFAULT now(),
    ends_at timestamp with time zone,
    max_uses integer,
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_coupons" PRIMARY KEY (id),
    CONSTRAINT "FK_course_coupons_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_coupons_courses_course_id" FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
    CONSTRAINT "CK_course_coupons_code" CHECK (code ~ '^[A-Z0-9_-]{3,24}$'),
    CONSTRAINT "CK_course_coupons_off" CHECK ((percent_off IS NULL) <> (amount_off_minor IS NULL)
      AND coalesce(percent_off, 1) BETWEEN 1 AND 100 AND coalesce(amount_off_minor, 1) > 0),
    CONSTRAINT "CK_course_coupons_max_uses" CHECK (max_uses IS NULL OR max_uses > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_coupons_code" ON course_coupons (branch_id, code);

-- One row per sale: online, at the desk, or given for free.
CREATE TABLE IF NOT EXISTS course_orders (
    -- Also Razorpay's reference for the payment (at most 40 characters).
    id character varying(40) NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    course_id text NOT NULL,
    coupon_id text,
    source character varying(12) NOT NULL,
    list_minor bigint NOT NULL,
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'creating',
    provider_ref character varying(64),
    short_url character varying(300),
    expires_at timestamp with time zone,
    invoice_id text,
    payment_id text,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_orders" PRIMARY KEY (id),
    CONSTRAINT "FK_course_orders_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_orders_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_orders_courses_course_id" FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_orders_course_coupons_coupon_id" FOREIGN KEY (coupon_id) REFERENCES course_coupons (id) ON DELETE SET NULL,
    CONSTRAINT "FK_course_orders_invoices_invoice_id" FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL,
    CONSTRAINT "CK_course_orders_amount" CHECK (amount_minor >= 0 AND list_minor >= amount_minor),
    CONSTRAINT "CK_course_orders_source" CHECK (source IN ('online', 'desk', 'free')),
    CONSTRAINT "CK_course_orders_status" CHECK (status IN ('creating', 'created', 'completed', 'expired', 'cancelled', 'failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_orders_one_open" ON course_orders (member_id, course_id) WHERE status IN ('creating', 'created');
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_orders_provider_ref" ON course_orders (provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS "IX_course_orders_course" ON course_orders (course_id);
CREATE INDEX IF NOT EXISTS "IX_course_orders_coupon" ON course_orders (coupon_id) WHERE coupon_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS "IX_course_orders_invoice" ON course_orders (invoice_id) WHERE invoice_id IS NOT NULL;

-- Who may watch what, now.
CREATE TABLE IF NOT EXISTS course_access (
    course_id text NOT NULL,
    member_id text NOT NULL,
    branch_id text NOT NULL,
    order_id character varying(40),
    starts_at timestamp with time zone NOT NULL DEFAULT now(),
    ends_at timestamp with time zone,
    CONSTRAINT "PK_course_access" PRIMARY KEY (course_id, member_id),
    CONSTRAINT "FK_course_access_courses_course_id" FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_access_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_access_course_orders_order_id" FOREIGN KEY (order_id) REFERENCES course_orders (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "IX_course_access_member" ON course_access (member_id);

CREATE TABLE IF NOT EXISTS course_progress (
    member_id text NOT NULL,
    lesson_id text NOT NULL,
    branch_id text NOT NULL,
    done_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_progress" PRIMARY KEY (member_id, lesson_id),
    CONSTRAINT "FK_course_progress_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_progress_course_lessons_lesson_id" FOREIGN KEY (lesson_id) REFERENCES course_lessons (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_course_progress_lesson" ON course_progress (lesson_id);

REVOKE ALL ON courses, course_videos, course_lessons, course_coupons, course_orders, course_access, course_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON courses, course_videos, course_lessons, course_coupons, course_orders, course_access, course_progress TO forge_runtime;

RESET search_path;
