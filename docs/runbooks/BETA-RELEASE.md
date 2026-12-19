# StudyOS — P0 Web Alpha Status & Beta Release Runbook

**Date:** 2026-12-19  
**Working Name:** StudyOS (public brand clearance pending — `studyos.in` already in use)

## 1. Completed & Verified P0 Implementation (Web Alpha + Backend + AI Worker)

| Phase | Commit | Epics / Tickets | Key Capabilities Implemented |
|---|---|---|---|
| 0 | `701237e` | Baseline | 6 blueprint specs extracted to `docs/`, `ADR-001`–`ADR-012`, `.gitignore`, `.antigravityignore` |
| 1 | `136f35f` | `EPIC-00` (`DEV-001`) | Turborepo + pnpm monorepo, `@studyos/config`, `@studyos/contracts` (Zod → OpenAPI 3.1), `@studyos/design` (WCAG AA light/dark tokens), 51-table PostgreSQL+`pgvector` schema w/ advisory-locked migrations & idempotent seeds, Compose (Postgres/Redis/RustFS on `127.0.0.1`), `apps/job-runner` (outbox + fenced leases), isolated Python `services/ai-worker`, GitHub Actions CI |
| 2 | `1875c6a` | `EPIC-01` (`DEV-002`, `DEV-003`) | Auth bootstrap (`adultAttested` + terms), dev-only HS256 fixture verifier (404 outside dev/test), HttpOnly cookie + double-submit CSRF, topics, `/me` profile/goals/preferences (`discoverable=false` & `memoryConsent=false` by default), immediate-disable delete request, `W02 /auth`, `W03 /onboarding`, `AppShell`, `W04 /home`, `W20 /settings` |
| 3 | `a6fcc2e` | `EPIC-02` (`DEV-004`), `EPIC-06a` (`DEV-005`) | Personal missions, milestones, tasks, versioned `task_progress` OCC, completion guard, timezone-validated `/planner`, solo focus state machine w/ `FOR UPDATE` lazy expiry & exact intended `finished_at`, private reflections, `W11`–`W14`, `W19` |
| 4 | `fefbf1b` | `EPIC-07` (`DEV-013`, `014`), `EPIC-08` (`DEV-015`–`018`) | S3/RustFS `StorageService` (quarantine PUT, ≤60s read URLs, magic `%PDF-` + SHA-256 verification), copy-on-share w/ provenance, private notes, notebooks w/ strict scope matching, real Postgres FTS + `pgvector` RRF (`k=60`) hybrid RAG w/ DB-reconstructed citations & abstention, 20/UTC-day `usage_ledger` quota, StudyBuddy consented memory & atomic preview/confirm proposals, `W15`–`W18` |
| 5 | `e6d6db6` | `EPIC-04` (`DEV-006`, `007`), `EPIC-03` (`DEV-008`, `009`), `EPIC-05` (`DEV-010`, `011`), `EPIC-06b` (`DEV-012`) | Spaces, role hierarchy, SHA-256 hashed invites w/ row-locked `maxUses`, owner transfer, last-owner rule, explainable DST-aware partner matching (no fake %, no private schedules), ordered connections & bilateral blocks, row-locked chat sequences + `clientMessageId` dedupe + tombstones + monotonic read acks, notifications, raw `ws` `/ws/v1` gateway w/ cookie auth & instant scope revocation, shared focus join/leave, `W05`–`W10` |
| 6 | `6484810` | `EPIC-09` (`DEV-019`) | Reports, staff-only `/admin/reports` + reasoned actions (`dismiss`, `warn`, `remove_content`, `suspend_user`, `close_space`) w/ WS revocation, `/appeals` & review, append-only `audit_log`, owner-isolated `/me/data-requests/:id/export` JSON bundle, allowlisted pseudonymous `/telemetry/events`, `W21 /moderation` |

## 2. Local Quick Start

```bash
cp infra/.env.example .env
pnpm infra:up                       # Postgres+pgvector, Redis, RustFS (127.0.0.1 only)
set -a && source .env && set +a
pnpm db:migrate && pnpm db:seed
cd services/ai-worker && uv run uvicorn studyos_ai_worker.app:create_app --factory --host 127.0.0.1 --port 8090 --no-access-log
# New terminals:
pnpm --filter @studyos/api dev      # http://127.0.0.1:4000 (/api/v1, /ws/v1)
env -u NODE_ENV pnpm --filter @studyos/web dev  # http://localhost:3000
```

> **Important:** When running `pnpm --filter @studyos/web build`, unset `NODE_ENV` if `.env` was sourced into the shell (`env -u NODE_ENV pnpm build`).

## 3. Incident & Recovery Procedure

1. **Detect & classify:** Inspect `/api/v1/health`, structured JSON logs (redacted by construction), and queue lag.
2. **Contain:** Revoke affected credentials/sessions, disable account via moderation `suspend_user` (triggers `wsGateway.revokeAllForUser`), or flip `AUTH_MODE=oidc` / pause AI worker routes.
3. **Preserve evidence:** Do not truncate `audit_log`, `moderation_actions`, or `reports`.
4. **Database restore drill (required before external beta):**
   - Take dump: `pg_dump "$DATABASE_URL" -Fc -f backup.dump`
   - Restore into an isolated DB, verify row counts, `pnpm --filter @studyos/db migrate -- --check`, and run `REQUIRE_DB=1 pnpm --filter @studyos/api test`.

## 4. Remaining Pre-Launch Gates (Honest Status — Not Yet Complete)

- [ ] **Android companion (`EPIC-10` / `DEV-020`):** `apps/mobile/` is still a placeholder; Expo implementation and physical device testing pending.
- [ ] **Production Auth Vendor (`ADR-007`):** Replace dev-only HS256 fixture verifier with a verified managed OIDC provider (Clerk/Supabase/Auth0/Keycloak). Startup already fails fast if `AUTH_MODE=dev_fixture` in `staging`/`production`.
- [ ] **Production LLM & Embedding Provider (`ADR-006`, `ADR-012`):** Current local worker uses deterministic `det-hash-384-v1` + `extractive-local-v1` (₹0 local mode). Pin production model + dimension `D` and run the labeled offline eval suite (≥90% supported accuracy, ≥95% abstention, 0 cross-scope leaks).
- [ ] **Object store image pinning & antivirus scanner:** Pin RustFS/S3 digest (or managed S3 in `ap-south-1`), wire ClamAV/equivalent in ingestion pipeline.
- [ ] **Node `job-runner` full handler loop:** Wire BullMQ `ingest` / `ai_answer` / `delete` purge handlers end-to-end (currently API executes ingest/RAG synchronously via `services/ai-worker` and `job-runner` provides fenced lease/outbox primitives).
- [ ] **Non-engineering Phase 0 & legal gates:** Brand/trademark check (vs `studyos.in`), 20–30 student interviews (IIT Bhilai), privacy policy/terms/takedown notice, moderation owner, k6 load tests (100 WS, 25 RPS, P95 <400ms), backup restore rehearsal, and WCAG screen-reader audit.
