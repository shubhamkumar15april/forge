# Forge — Status Register (`STATUS.md`)

> Current deployment and server architecture are documented in the [architecture](ARCHITECTURE.md) and [deployment guide](SUPABASE_CLOUDFLARE.md). The implementation references below describe the original project baseline.

- **Specification Baseline:** [FORGE_SPEC.md](FORGE_SPEC.md) (v1.4, 30 November 2026)
- **Current Progress:** **Next.js `/api/v1` BFF + Supabase DB/Auth/Cron + Liquid Glass UI + Full M5 Integrations (`A22`) `verified`** (M0–M5 Phases 1–4 implemented and verified; connectors default safely to `Not connected` until configured by Owner)
- **Last Updated:** 9 December 2026
- **Status Labels (Part 2 section 22.1):** `implemented`, `verified`, `unverified`, `blocked`, `future`, `disconnected`

---

## 1. Milestone Summary

| Milestone | Status | Summary |
|---|---|---|
| **M0 Foundation** | **`verified`** | All frontend checks pass under Node `v24.22.3`; `.NET 10.0.404` build passes with 0 warnings; `Forge.Domain.Tests`, `Forge.Api.Tests`, and `Forge.Database.Tests` pass against Docker PostgreSQL `18.1-alpine`. |
| **M1 Demo** | **`verified`** | All 17 core M1 screens, 12-member fixtures, `8/8` Vitest tests, and `6/6` Playwright Demo tests (`AC-043`–`AC-047`, `AC-050`) pass. |
| **M2 Server core** | **`verified`** | All 100 assigned `AC-` criteria implemented and verified: `Forge.Domain.Tests` (`10/10`), `Forge.Database.Tests` (`15/15`), `Forge.Api.Tests` (`5/5`), live `docs/openapi.json` -> `schema.d.ts` generation, all 24 Next.js 16.4.6 routes built, and `3/3` live Server-Mode Playwright E2E tests (`AC-048`, `AC-049`, setup, enrollment, billing, 390 px) passing against PG 18. |
| **M3 Operations** | **`verified`** | All 36 assigned `AC-` criteria implemented and verified: `Forge.Domain.Tests` (`11/11`), `Forge.Database.Tests` (`20/20`), `Forge.Api.Tests` (`7/7`), 37 Next.js routes (`eslint` 0, `tsc` 0), `5/5` live Server Playwright + `@axe-core/playwright` (`1280/768/390px` + 200% zoom), and `6/6` Demo Playwright regression passing. |
| **M4 Production readiness** | **`verified`** | All 3 assigned `AC-` criteria (`AC-130`, `AC-143`, `AC-144`) + Owner TOTP MFA (`AC-132`), Caddy 2 reverse proxy (`caddy validate` clean), `docs/RUNBOOK.md`, `Forge.Domain.Tests` (`11/11`), `Forge.Database.Tests` (`22/22`), `Forge.Api.Tests` (`9/9` incl. `A10.1`/`A10.2` benchmark under 3.5 GB Docker WSL2), `6/6` Server Playwright+Axe (`1280/768/390px` + 200% zoom + M4 MFA UI), and `6/6` Demo Playwright passing. |
| **Workspace Customization (Phase 1–3)** | **`verified`** | Multi-branch preferences (`GET/PUT /api/v1/preferences`), per-user cross-device PostgreSQL sync (`GET/PUT/DELETE /api/v1/me/preferences`), individual Desk KPI toggles (`hiddenKpis`), 4 one-click role presets, and `<ViewCustomizer />` across all 18 operational & admin views verified (`12/12` Vitest, `7/7` Server+Axe, `8/8` Demo E2E). |
| **M5 Optional extensions** | **Phases 1–4 `verified`** | **TimeWatch iDMS Biometrics (Phases 1–4)** (`AES-256-GCM` keys, `GetDeviceList`/`SyncTime`/`PullLogs`/`GetCommands`, lifecycle member sync `AddUser`/`DeleteUser`/`GetUserDetails`, replay-safe `GetPunchData` ingestion + manual review queue, terminal revocation & branch reconciliation) plus **A22 External Connectors** (HMAC-SHA256 payment webhooks + invoice reconciliation, durable SMS/WhatsApp/email reminder queue with opt-in consent & exponential backoff, and audited accounting CSV exports). |

---

## 2. Current-Session Command & Verification Log (1 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `dotnet test server/tests/Forge.Domain.Tests` | root | `0` | `10 passed / 0 failed / 0 skipped` | Domain primitives, freeze/resume, refund deallocation math |
| `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 60s` | root | `0` | `15 passed / 0 failed / 0 skipped` | PG 18 append-only `forge_app`, `btree_gist`, rollback (`AC-002`), row locks, lifecycle catch-up |
| `dotnet test server/tests/Forge.Api.Tests --blame-hang-timeout 60s` | root | `0` | `5 passed / 0 failed / 0 skipped` | OpenAPI snapshot + full M2 API integration & acceptance suites |
| `npm.cmd run lint && npm.cmd run typecheck && npm.cmd run test` | `client/` | `0` | `0` lint/TS errors; `8/8` Vitest passed | `eslint`, `tsc --noEmit` strict, unit tests |
| `powershell -ExecutionPolicy Bypass -File .\scripts\test\run_m2_server_e2e.ps1` | root | `0` | `3 passed / 0 failed / 0 skipped` | Live PG 18 + `Forge.Api` + Next.js server build (`AC-048`, `AC-049`, M2 flows) |
| `$env:NEXT_PUBLIC_FORGE_MODE="demo"; npm.cmd run build && npx.cmd playwright test` | `client/` | `0` | `24/24` routes; `6 passed / 0 failed / 0 skipped` | Demo Mode regression (`AC-043`–`AC-047`, `AC-050`) |
| `dotnet test server/tests/Forge.Domain.Tests --blame-hang-timeout 45s` | root | `0` | `11 passed / 0 failed / 0 skipped` | Includes M3 `LeadStateMachine` (`AC-090`) |
| `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 60s` | root | `0` | `20 passed / 0 failed / 0 skipped` | PG 18 append-only M3 tables, `AC-037`, `AC-069`, `AC-142`, `AC-145` |
| `dotnet test server/tests/Forge.Api.Tests --blame-hang-timeout 90s` | root | `0` | `7 passed / 0 failed / 0 skipped` | OpenAPI snapshot + M2 + M3 full acceptance & integration suites |
| `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\test\run_m3_server_e2e.ps1` | root | `0` | `0 lint/TS errors; 5/5 Server+Axe + 6/6 Demo` | Prior M3 gate run (pre-M4) |
| `docker run --rm -v "${PWD}\deploy\proxy\Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.8.4-alpine caddy validate --config /etc/caddy/Caddyfile` | root | `0` | `Valid configuration` | Production TLS proxy, HSTS, strict CSP, `/api/*` routing |
| `dotnet test server/tests/Forge.Domain.Tests --blame-hang-timeout 45s` | root | `0` | `11 passed / 0 failed / 0 skipped` | Domain primitives, freeze/resume, refund math, lead FSM |
| `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 120s` | root | `0` | `22 passed / 0 failed / 0 skipped` | M4 AES-256-GCM encrypted backup/restore & tombstone replay (`AC-143`), rolling credential/DP key rotation & rollback (`AC-144`), PG 18 append-only |
| `dotnet test server/tests/Forge.Api.Tests --logger "console;verbosity=detailed" --blame-hang-timeout 300s` | root | `0` | `9 passed / 0 failed / 0 skipped` | Includes `M4MfaIntegrationTests` (`AC-132`), `AC-130` `A10.1`/`A10.2` benchmark (`51.7 ms` search p95, `469.4 ms` report p95 @ 3.5 GB Docker), & live `docs/openapi.json` snapshot |
| `npm.cmd run gen:api && npm.cmd run test` | `client/` | `0` | `schema.d.ts` synced; `8/8` Vitest passed | OpenAPI client regeneration & strict frontend unit tests |
| `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test/run_m3_server_e2e.ps1` | root | `0` | `0 lint/TS errors; 37/37 routes; 6/6 Server+Axe + 6/6 Demo` | Full M2+M3+M4 MFA UI E2E + `@axe-core/playwright` WCAG 2.2 AA (`1280/768/390px` & 200% zoom) + Demo regression |

---

## 3. Customization Phase 3 Verification Log (5 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `dotnet test server/tests/Forge.Domain.Tests -c Release --blame-hang-timeout 60s` | root | `0` | `11 passed / 0 failed / 0 skipped` | Domain primitives & FSM |
| `dotnet test server/tests/Forge.Database.Tests -c Release --blame-hang-timeout 120s` | root | `0` | `22 passed / 0 failed / 0 skipped` | PG 18 append-only, isolation, M4 encryption & rotation |
| `dotnet test server/tests/Forge.Api.Tests -c Release --blame-hang-timeout 300s` | root | `0` | `9 passed / 0 failed / 0 skipped` | Includes `GET/PUT/DELETE /api/v1/me/preferences`, branch default RBAC, & OpenAPI `docs/openapi.json` snapshot sync |
| `npm.cmd run gen:api && npx.cmd eslint . && npx.cmd tsc --noEmit && npm.cmd run test` | `client/` | `0` | `schema.d.ts` synced; `0` lint/TS errors; `12/12` Vitest passed | Includes `normalizePreferences` & `ROLE_PRESETS` tests |
| `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test/run_m3_server_e2e.ps1` | root | `0` | `0 lint/TS errors; 37/37 routes; 7/7 Server+Axe + 8/8 Demo` | Includes PG preference cross-device persistence + Demo Desk/View customizer tests |

---

## 4. Next.js /api/v1 BFF + Supabase Architecture Verification Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd --prefix client ls eslint eslint-config-next` | root | `0` | `eslint@9.39.5` aligned (`0` peer errors) | Fixed `eslint@10` vs `eslint-config-next@16.4.6` conflict |
| `npm.cmd --prefix client run lint && npm.cmd --prefix client run typecheck` | root | `0` | `0` lint/TS errors | Strict TypeScript + ESLint after backend & theme hardening |
| `npm.cmd --prefix client run test` | root | `0` | `4 files / 15 passed / 0 failed` | Includes `api-contract.test.ts` + `globals.css`/`appearance.ts` contrast & token parity test |
| `npm.cmd --prefix client run build` | root | `0` | All routes built (`next build --webpack`) | Verified single-origin UI + `/api/v1/[...path]` bundle |
| `NEXT_PUBLIC_FORGE_MODE=demo npx.cmd playwright test` | `client/` | `0` | `9 passed / 0 failed / 0 skipped` | Verified custom light/dark glass themes, routes, 390 px layout, & Desk customization |

---

## 5. 5,000+ User Scale & UI/UX Pagination Upgrade Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npx.cmd eslint . && npx.cmd tsc --noEmit && npm.cmd run test` | `client/` | `0` | `0` lint/TS errors; `5 files / 20 passed / 0 failed` | Covers `pagination.ts` HMAC keyset cursors, `ilikePattern`, and `<MemberCombobox>` |
| `npm.cmd run build` (Server mode) | `client/` | `0` | `37` static + dynamic routes built | Clean production bundle after backend + frontend 5,000-user scaling edits |
| `$env:NEXT_PUBLIC_FORGE_MODE="demo"; $env:FORGE_DEMO_PORT="3006"; npm.cmd run build; npx.cmd playwright test` | `client/` | `0` | `37` routes built; `9 passed / 0 failed / 0 skipped` | Full Demo Mode Playwright regression verified |

---

## 6. SQL Injection, Pen-Test & Security Hardening Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npx.cmd eslint . && npx.cmd tsc --noEmit && npm.cmd run test` | `client/` | `0` | `0` lint/TS errors; `6 files / 25 passed / 0 failed` | Added `security-hardening.test.ts` (NUL guards, CSV prefixes, throttle spoofing, Secure cookies, CSP headers) |
| `npm.cmd run build` (Demo + `playwright test`) | `client/` | `0` | `37` routes built; `9 passed / 0 failed / 0 skipped` | Verified Demo flows under active `Content-Security-Policy` and security headers |
| `npm.cmd run build` (Server mode) | `client/` | `0` | `37` static + dynamic routes built | Verified production Next.js `/api/v1` BFF bundle cleanly |

---

## 7. Folder Structure Standardization Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd run verify` | root | `0` | `0` lint/TS errors; `6 files / 25 passed`; `37` Next.js routes built | Verified Next.js Route Groups, `components/{ui,layout,members}`, `__tests__/{server,ui}`, root `.editorconfig`, & root scripts |

---

## 8. Architecture Scalability & Resilience Verification Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd run verify` | root | `0` | `0` lint/TS errors; `7 files / 27 passed`; `36` static + dynamic routes built | Added `architecture-scale.test.ts` (claims coalescing, cookie replay, `/api/health` readiness); hardened pooling, timeouts, CTE session auth, indexes, & smart cron |
| `npm.cmd run build` (Demo + `playwright test`) | `client/` | `0` | `36` static + dynamic routes built; `9 passed / 0 failed / 0 skipped` | Verified Demo Mode E2E with GET coalescing & auth retry updates |

---

## 9. M5 Phase 1 (TimeWatch iDMS Biometric Gateway & Device Registry) Verification Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd run verify` | root | `0` | `0` lint/TS errors; `8 files / 31 passed / 0 failed`; `36` static + dynamic routes built | Includes `biometrics-phase1.test.ts` (4 tests) and `api-contract.test.ts` OpenAPI parity (`docs/openapi.json` synced with all 6 `/api/v1/integrations/biometrics*` routes) |
| `$env:NEXT_PUBLIC_FORGE_MODE="demo"; $env:FORGE_DEMO_PORT="3006"; npm.cmd run build; npx.cmd playwright test` | `client/` | `0` | `36` routes built; `9 passed / 0 failed / 0 skipped` | Verified Demo Mode settings routes (`/settings/integrations`), theme/contrast, and Desk customization regression |

---

## 10. M5 Phases 2–4 (Complete A22 Biometrics, Webhooks, Durable Reminders & Accounting) Verification Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd run verify` | root | `0` | `0` lint/TS errors (`0` warnings); `11 files / 38 passed / 0 failed`; `36` static + dynamic routes built | Verified `biometrics-phase1` through `biometrics-phase4` (`11` unit tests), `api-contract.test.ts` exact OpenAPI parity across all 27 new/existing M5 endpoints, Next.js build, & type safety |
| `$env:NEXT_PUBLIC_FORGE_MODE="demo"; $env:FORGE_DEMO_PORT="3006"; npm.cmd run build; npx.cmd playwright test` | `client/` | `0` | `36` routes built; `9 passed / 0 failed / 0 skipped` | Verified Demo Mode safely isolates M5 behind `"Server Mode only"` guards with zero regressions across UI routes |

---

## 11. Adversarial Integration Security & UI Polish Verification Log (9 December 2026)

| Command | Working Dir | Exit Code | Result / Counts | Notes |
|---|---|---|---|---|
| `npm.cmd run verify` | root | `0` | `0` lint/TS errors (`0` warnings); `12 files / 43 passed / 0 failed`; `36` static + dynamic routes built | Added `outbound-security.ts` & `integrations-security.test.ts` (loopback/hex/mapped-IPv6/DNS-rebinding SSRF blocks, per-branch AES-256-GCM AAD, uniform 401 + rate-limited webhooks, bounded reads, secret strength & redaction) |
| `$env:NEXT_PUBLIC_FORGE_MODE="demo"; $env:FORGE_DEMO_PORT="3006"; npm.cmd run build; npx.cmd playwright test` | `client/` | `0` | `36` routes built; `9 passed / 0 failed / 0 skipped` | Verified UI cleanup removing M5 rollout roadmap, internal API/SQL names, and raw webhook path box |
