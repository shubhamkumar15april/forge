-- Student app redesign: summary cards, side menu, colour mode and picture-only banners.
-- Empty lists mean "not designed yet"; the app then uses the built-in design.
SET search_path TO forge, extensions, public;

ALTER TABLE app_settings
    ADD COLUMN IF NOT EXISTS cards jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS menu jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS look jsonb NOT NULL DEFAULT '{}';
ALTER TABLE app_settings DROP CONSTRAINT IF EXISTS "CK_app_settings_menu";
ALTER TABLE app_settings ADD CONSTRAINT "CK_app_settings_menu" CHECK (
  jsonb_typeof(cards) = 'array' AND jsonb_typeof(menu) = 'array' AND jsonb_typeof(look) = 'object'
  AND length(cards::text) + length(menu::text) + length(look::text) <= 16384
);

ALTER TABLE app_banners ADD COLUMN IF NOT EXISTS picture_only boolean NOT NULL DEFAULT false;
