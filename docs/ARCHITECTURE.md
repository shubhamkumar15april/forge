# Forge architecture

The Next.js App Router serves the UI and the `/api/v1` endpoints from one origin. Local development uses Node.js 24. Cloudflare Workers runs the production build with OpenNext and connects to Supabase PostgreSQL through Hyperdrive. Supabase Auth verifies credentials. Forge sessions and branch assignments determine access to the gym workspace.

## Server code

| Directory | Responsibility |
| --- | --- |
| `client/src/app` | Next.js App Router organized by domain Route Groups (`(auth)`, `(operations)`, `(revenue)`, `(training)`, `(admin)`, `(portal)`, `(system)`) and `/api` entrypoints |
| `client/src/components` | Layered frontend UI (`ui/` design primitives, `layout/` shell & page chrome, `members/` member selectors & badges, `dashboard/`, `settings/`) |
| `client/src/server/api` | Route registration and matching, session and role enforcement, request validation, keyset pagination, and HTTP responses |
| `client/src/server/features` | Branch-scoped operations for members, memberships, billing, classes, staff, reports, and privacy |
| `client/src/server/features/identity` | Setup, sign-in, password changes, branch switching, session lifecycle, and MFA |
| `client/src/server/domain` | Roles and branch-local date helpers shared across features |
| `client/src/server/services` | Audit logging and transactional idempotency shared across features |
| `client/src/server/platform` | PostgreSQL connections (with nested `SAVEPOINT` transactions), Supabase Auth clients, and cryptographic primitives |
| `client/src/__tests__` | Vitest suites separated by runtime layer (`server/` API & security suites, `ui/` frontend & store suites) |
| `supabase/` | PostgreSQL migrations and routines, the CSV preview function, and privacy recovery SQL |

Add an HTTP operation to its feature’s route definitions and update OpenAPI. The API entry point delegates to the dispatcher, which matches the method and path, checks CSRF and access, and passes the request context to the operation. The contract test checks the registered operations against `docs/openapi.json`.

Feature code owns its SQL, validation, transaction boundaries, and audit events. Multi-step writes use one connection so row locks, mutations, idempotency records, and audit events share a transaction. Migrations enforce database invariants and install the scheduled maintenance job.

## Credentials and isolation

- Local Next.js connects as `forge_runtime`. The Worker gets the same restricted role through Hyperdrive with query caching disabled. The setup and recovery scripts use a separate operator connection.
- The CSV preview function authenticates a short-lived signature and uses the restricted `forge_importer` role. Apply runs through the Forge API.
- Supabase Auth cookies and Forge session cookies are server-managed. Requests bind Supabase claims to a Forge session, user, and active branch. The dispatcher applies role checks and enforces password changes and CSRF protections.
- API errors use stable problem codes and correlation IDs. Server logs identify the selected route and any PostgreSQL SQLSTATE while keeping credentials and request bodies out of the log.
- The service worker serves the offline page and caches public assets. Session and business API responses are marked private and excluded from offline storage.

See the [deployment guide](SUPABASE_CLOUDFLARE.md) and [operations runbook](RUNBOOK.md) for setup and recovery.
