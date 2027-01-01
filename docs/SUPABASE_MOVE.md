# Moving Forge to the new Supabase project

Forge moved on 13 Dec 2026 to a new Supabase project on the owner's main account:

| | |
| --- | --- |
| Project ref | `urdyvuoauzdkjkijgjrn` |
| Region | `ap-northeast-1` (Tokyo) |
| API URL | `https://urdyvuoauzdkjkijgjrn.supabase.co` |
| Dashboard | https://supabase.com/dashboard/project/urdyvuoauzdkjkijgjrn |

## Already done

- All 15 migrations in `supabase/migrations` are applied, and the migration history uses the same version numbers as the files, so `supabase db push` shows nothing pending.
- The schema was checked against a database built straight from the migration files: tables, columns, constraints, functions and grants are identical. Indexes match except for how Postgres prints the `extensions.` prefix.
- Both cron jobs exist: `forge-maintenance` (every 15 min) and `forge-batch-schedules` (daily 00:15 UTC).
- GraphQL (`pg_graphql`) is not installed. Migration `20261213000300_lock_down_data_api.sql` closes the only Data API function a new project exposes.
- `client/.env.example.local` points at the new project. `SUPABASE_URL` and the publishable key are filled in.

## What you change, and where

1. **`client/.env.local`** (your computer). Start from `client/.env.example.local`, or from the filled copy in the project files, which already has generated app secrets and role passwords. Fill in:
   - `SUPABASE_SECRET_KEY`: Dashboard → Settings → API Keys → Secret keys.
   - `<db-password>` in `FORGE_MIGRATION_DATABASE_URL`: Settings → Database. Reset it there if you don't know it.
   - `<pooler-host>` in both database URLs: the **Connect** button → Session pooler.
   - The CA certificate path: Settings → Database → SSL Configuration → download.
2. **Database roles and first sign-in.** From the repository root run
   `npm --prefix client run supabase:setup -- --configure-runtime --configure-import`.
   This sets the `forge_runtime` and `forge_importer` passwords from your `.env.local` and prints a single-use setup token. Then run `npm --prefix client run dev` and open `http://localhost:3000/setup` with that token.
3. **Supabase dashboard settings.**
   - Authentication → Sign In / Providers: turn off "Allow new users to sign up" and anonymous sign-ins. Keep email + password on.
   - Authentication → URL Configuration: set Site URL to your Forge address.
   - Settings → Data API: turn the Data API off. Forge never uses it; all data goes through `/api/v1`.
4. **CSV import function.** `supabase link --project-ref urdyvuoauzdkjkijgjrn`, then `supabase functions deploy forge-csv-preview`, then set its secrets `FORGE_IMPORT_SECRET` (same value as in `.env.local`) and `FORGE_IMPORT_DATABASE_URL` (user `forge_importer.urdyvuoauzdkjkijgjrn`, the import role password, the pooler host).
5. **Cloudflare.**
   - Hyperdrive: create a new configuration for the new `forge_runtime` URL with caching off, and put its ID in `FORGE_HYPERDRIVE_ID`.
   - Worker secrets: replace `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `FORGE_APP_SECRET`, `FORGE_IMPORT_SECRET`, `FORGE_MFA_KEY_ID`, `FORGE_MFA_KEYS` (`npx wrangler secret put NAME` in `client/`).
   - Rebuild and deploy: `npm run cf:build`, then `npm run cf:deploy`.
6. **GitHub Actions secrets** (repository → Settings → Secrets and variables → Actions): update `FORGE_MIGRATION_DATABASE_URL` so the nightly backup reads the new project.

## Data from the old project

The new project starts empty. If the old project holds real students or payments, copy them over **before** you open `/setup` in step 2 (a restore needs an empty database):

1. Point `FORGE_MIGRATION_DATABASE_URL` at the **old** project and run `npm --prefix client run backup -- create forge.bak` and `npm --prefix client run backup -- tombstones tombstones.bak`.
2. Point `FORGE_RESTORE_DATABASE_URL` at the **new** project and run `npm --prefix client run backup -- restore forge.bak tombstones.bak`. Skip the `/setup` page afterwards and sign in with your existing account.

Users sign in again after a restore. When the new project works, pause or delete the old one.
