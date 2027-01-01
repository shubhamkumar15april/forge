# Forge

Forge is a gym management app built with Next.js App Router, TypeScript, and Tailwind CSS. Supabase provides Auth, PostgreSQL, scheduled maintenance, and the CSV preview function. Cloudflare Workers hosts the UI and `/api/v1` through OpenNext.

## Development

With Node.js 24 LTS, install the client dependencies from the repository root.

```sh
npm ci --prefix client
npm run dev
```

For a new Supabase project, configure `client/.env.local` from [the template](client/.env.example.local) (see [the move to the new project](docs/SUPABASE_MOVE.md)) and follow the [Supabase setup guide](docs/SUPABASE_CLOUDFLARE.md) before starting the app. Visit `http://localhost:3000/setup` to initialize an empty database or `/login` to sign in.

Run `npm run start:demo` for the browser-only demo at `http://localhost:3000/overview`.

## Switch another laptop to this branch

From the existing Forge checkout, run `git status --short` and `git fetch origin`. If the working tree is clean, switch to the new branch.

```sh
git switch --track origin/nextjs-supabase
npm ci --prefix client
```

If the old checkout has local edits or you want to run both versions, create a second checkout from the same repository instead.

```sh
git worktree add --track -b nextjs-supabase ../forge-nextjs origin/nextjs-supabase
cd ../forge-nextjs
npm ci --prefix client
```

1. Use Node.js 24 LTS. On the working laptop, copy the runtime values from `client/.env.local` through a secure channel. On the other laptop, put them in `client/.env.local` in the new checkout. Use `NEXT_PUBLIC_FORGE_MODE=server`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `FORGE_DATABASE_URL`, `FORGE_APP_SECRET`, `FORGE_IMPORT_SECRET`, and the MFA key settings if configured. Keep the app and MFA keys the same when using the same Supabase project. The migration admin URI and role setup passwords are for operator scripts.
2. If `FORGE_DATABASE_URL` includes `sslrootcert`, copy the CA certificate as well and update that parameter to the URL-encoded absolute path on the other laptop. [Database connection setup](docs/SUPABASE_CLOUDFLARE.md#set-up-supabase)
3. Run `npm run dev`. If port 3000 is already occupied, run `node client/node_modules/next/dist/bin/next dev client --webpack --port 3002` and use port 3002 for the checks below.
4. Open [database health](http://localhost:3000/api/v1/health), then [sign in](http://localhost:3000/login) with the account you already created in Supabase-backed Forge. An initialized project is ready to use from either laptop. Records from the older local PostgreSQL installation stay in that database.

## Verification and deployment

```sh
npm run verify:client
npm run cf:build
npm run cf:verify
```

See the [deployment guide](docs/SUPABASE_CLOUDFLARE.md) for the Supabase migrations, environment variables, Hyperdrive, and Cloudflare release commands. The [operations runbook](docs/RUNBOOK.md) covers health checks, recovery, and credential rotation.

## Code and contracts

- `client/src/app` contains pages and the Next.js API entry point.
- `client/src/server` contains the [server architecture](docs/ARCHITECTURE.md).
- `supabase/` contains database migrations, the CSV preview function, and recovery SQL.
- [OpenAPI](docs/openapi.json) defines the HTTP contract. Run `npm --prefix client run gen:api` after changing the contract.
- [Forge specification](docs/FORGE_SPEC.md) and [acceptance index](docs/ACCEPTANCE.md) describe the product and its acceptance criteria.
