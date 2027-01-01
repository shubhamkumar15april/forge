-- Phase 3: student app (Android + iPhone).
--   * app_settings: what the app's home screen shows, in which order, and how it moves
--   * app_banners:  banners an admin pushes to all students, one batch or one dance style
--   * app_events:   events shown in the app, with "I'm coming" replies in app_event_replies
--   * sessions.client_kind: the app keeps a student signed in for weeks, the web portal does not
-- Pictures and uploaded animations are links or R2 keys, never file contents.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS app_settings (
    branch_id text NOT NULL,
    sections jsonb NOT NULL,
    motion jsonb NOT NULL,
    links jsonb NOT NULL,
    version integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_settings" PRIMARY KEY (branch_id),
    CONSTRAINT "FK_app_settings_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_settings_shapes" CHECK (
      jsonb_typeof(sections) = 'array' AND jsonb_typeof(motion) = 'object' AND jsonb_typeof(links) = 'array'
    ),
    CONSTRAINT "CK_app_settings_size" CHECK (length(sections::text) + length(motion::text) + length(links::text) <= 16384)
);

CREATE TABLE IF NOT EXISTS app_banners (
    id text NOT NULL,
    branch_id text NOT NULL,
    title character varying(80) NOT NULL,
    body character varying(240),
    -- An https link or an R2 key (media/<branch>/<file>).
    image_ref character varying(600),
    background character varying(24) NOT NULL DEFAULT 'brand',
    animation_ref character varying(600),
    button_label character varying(24),
    button_target character varying(600),
    audience character varying(8) NOT NULL DEFAULT 'all',
    audience_id text,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    sort_order integer NOT NULL DEFAULT 0,
    status character varying(12) NOT NULL DEFAULT 'draft',
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_banners" PRIMARY KEY (id),
    CONSTRAINT "FK_app_banners_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_banners_title" CHECK (length(btrim(title)) > 0),
    CONSTRAINT "CK_app_banners_status" CHECK (status IN ('draft', 'published')),
    CONSTRAINT "CK_app_banners_audience" CHECK (
      (audience = 'all' AND audience_id IS NULL) OR (audience IN ('batch', 'style') AND audience_id IS NOT NULL)
    ),
    CONSTRAINT "CK_app_banners_dates" CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS "IX_app_banners_branch" ON app_banners (branch_id, status, sort_order);

CREATE TABLE IF NOT EXISTS app_events (
    id text NOT NULL,
    branch_id text NOT NULL,
    title character varying(120) NOT NULL,
    description character varying(2000),
    venue character varying(160),
    image_ref character varying(600),
    background character varying(24) NOT NULL DEFAULT 'brand',
    animation_ref character varying(600),
    audience character varying(8) NOT NULL DEFAULT 'all',
    audience_id text,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    replies_open boolean NOT NULL DEFAULT true,
    status character varying(12) NOT NULL DEFAULT 'draft',
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_events" PRIMARY KEY (id),
    CONSTRAINT "FK_app_events_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_app_events_title" CHECK (length(btrim(title)) > 0),
    CONSTRAINT "CK_app_events_status" CHECK (status IN ('draft', 'published', 'cancelled')),
    CONSTRAINT "CK_app_events_audience" CHECK (
      (audience = 'all' AND audience_id IS NULL) OR (audience IN ('batch', 'style') AND audience_id IS NOT NULL)
    ),
    CONSTRAINT "CK_app_events_dates" CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS "IX_app_events_branch_ends" ON app_events (branch_id, ends_at);

CREATE TABLE IF NOT EXISTS app_event_replies (
    event_id text NOT NULL,
    member_id text NOT NULL,
    branch_id text NOT NULL,
    going boolean NOT NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_app_event_replies" PRIMARY KEY (event_id, member_id),
    CONSTRAINT "FK_app_event_replies_app_events_event_id" FOREIGN KEY (event_id) REFERENCES app_events (id) ON DELETE CASCADE,
    CONSTRAINT "FK_app_event_replies_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_app_event_replies_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_app_event_replies_member" ON app_event_replies (member_id);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client_kind character varying(8) NOT NULL DEFAULT 'web';
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS "CK_sessions_client_kind";
ALTER TABLE sessions ADD CONSTRAINT "CK_sessions_client_kind" CHECK (client_kind IN ('web', 'app'));

GRANT SELECT, INSERT, UPDATE, DELETE ON app_settings, app_banners, app_events, app_event_replies TO forge_runtime;
REVOKE ALL ON app_settings, app_banners, app_events, app_event_replies FROM PUBLIC, anon, authenticated;
