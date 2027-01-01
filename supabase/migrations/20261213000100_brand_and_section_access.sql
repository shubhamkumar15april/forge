-- Phase 0 extras: an academy-wide brand (name, tagline, logo, logo palette) and
-- super-admin control over which sections each staff account can open.
SET search_path TO forge, extensions, public;

-- One row for the whole academy. Branches keep their own name; the brand is what
-- students and staff see in the header, login page and browser tab.
CREATE TABLE IF NOT EXISTS brand_settings (
    id smallint NOT NULL DEFAULT 1,
    name character varying(60) NOT NULL,
    short_name character varying(24) NOT NULL,
    tagline character varying(80) NOT NULL DEFAULT '',
    -- A small, browser-compressed logo (max 256 px, WebP/PNG/JPEG). It moves to R2
    -- in Phase 4; until then it is capped at ~96 KB so it never bloats the database.
    logo_data_url text,
    -- Up to three seed colours picked from the logo in the browser.
    palette text[] NOT NULL DEFAULT '{}',
    version integer NOT NULL DEFAULT 1,
    updated_by text,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_brand_settings" PRIMARY KEY (id),
    CONSTRAINT "CK_brand_settings_singleton" CHECK (id = 1),
    CONSTRAINT "CK_brand_settings_name" CHECK (length(btrim(name)) > 0),
    CONSTRAINT "CK_brand_settings_short_name" CHECK (length(btrim(short_name)) > 0),
    CONSTRAINT "CK_brand_settings_logo" CHECK (
      logo_data_url IS NULL OR (
        length(logo_data_url) <= 131072
        AND logo_data_url ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
      )
    ),
    CONSTRAINT "CK_brand_settings_palette" CHECK (
      cardinality(palette) <= 3
      AND array_to_string(palette, ',') ~ '^(#[0-9A-F]{6}(,#[0-9A-F]{6}){0,2})?$'
    )
);

INSERT INTO brand_settings (id, name, short_name, tagline)
VALUES (1, 'Forge', 'Forge', 'Dance, in motion')
ON CONFLICT (id) DO NOTHING;

-- NULL means "the role's default sections". A list narrows what a non-owner can
-- open; owners (super admins) always see every section.
ALTER TABLE users ADD COLUMN IF NOT EXISTS section_access text[];

ALTER TABLE users DROP CONSTRAINT IF EXISTS "CK_users_section_access";
ALTER TABLE users ADD CONSTRAINT "CK_users_section_access" CHECK (
  section_access IS NULL OR (
    cardinality(section_access) <= 32
    AND array_to_string(section_access, ',') ~ '^([a-z_]{2,32}(,[a-z_]{2,32})*)?$'
  )
);

GRANT SELECT, UPDATE ON brand_settings TO forge_runtime;
