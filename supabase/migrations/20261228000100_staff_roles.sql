-- Phase 2: custom staff roles.
-- A role is a named list of permission keys (client/src/lib/access/permissions.ts), shared by
-- the whole academy and given to a person per branch. People without one keep their built-in role.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS staff_roles (
    id text NOT NULL,
    name character varying(60) NOT NULL,
    description character varying(200),
    -- Which built-in role it behaves like where rows are scoped by role (an instructor sees only their own students).
    base_role character varying(16) NOT NULL,
    permissions text[] NOT NULL,
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_staff_roles" PRIMARY KEY (id),
    CONSTRAINT "CK_staff_roles_name" CHECK (length(btrim(name)) > 0),
    CONSTRAINT "CK_staff_roles_base" CHECK (base_role IN ('manager', 'reception', 'trainer')),
    CONSTRAINT "CK_staff_roles_permissions" CHECK (
      cardinality(permissions) BETWEEN 1 AND 100
      AND array_to_string(permissions, ',') ~ '^[a-z_]+\.[a-z_]+(,[a-z_]+\.[a-z_]+)*$'
    )
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_staff_roles_name" ON staff_roles (lower(name));

ALTER TABLE user_branches ADD COLUMN IF NOT EXISTS staff_role_id text;
ALTER TABLE user_branches DROP CONSTRAINT IF EXISTS "FK_user_branches_staff_roles_staff_role_id";
ALTER TABLE user_branches ADD CONSTRAINT "FK_user_branches_staff_roles_staff_role_id"
  FOREIGN KEY (staff_role_id) REFERENCES staff_roles (id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "IX_user_branches_staff_role" ON user_branches (staff_role_id) WHERE staff_role_id IS NOT NULL;

REVOKE ALL ON staff_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_roles TO forge_runtime;

RESET search_path;
