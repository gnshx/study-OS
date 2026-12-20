# StudyOS — P0 Beta Release Runbook & Verification Status

**Updated:** 2026-12-20  
**Working Name:** StudyOS (public brand clearance pending — `studyos.in` already in use)

## 1. Completed & Verified P0 Implementation

| Phase | Commit | Epics / Tickets | Key Capabilities Implemented |
|---|---|---|---|
| 0 | `701237e` | Baseline | 6 blueprint specs extracted to `docs/`, `ADR-001`–`ADR-012`, `.gitignore`, `.antigravityignore` |
| 1 | `136f35f` | `EPIC-00` (`DEV-001`) | Turborepo + pnpm monorepo, `@studyos/config`, `@studyos/contracts` (Zod → OpenAPI 3.1), `@studyos/design` (WCAG AA light/dark tokens), 51-table PostgreSQL+`pgvector` schema w/ advisory-locked migrations & idempotent seeds, Compose (Postgres/Redis/RustFS on `127.0.0.1`), `apps/job-runner`, Python `services/ai-worker`, GitHub Actions CI |
| 2 | `1875c6a` | `EPIC-01` (`DEV-002`, `DEV-003`) | Auth bootstrap (`adultAttested` + terms), dev-only HS256 fixture verifier (404 outside dev/test), HttpOnly cookie + double-submit CSRF, topics, `/me` profile/goals/preferences, immediate-disable delete request, `W02`–`W04`, `W20` |
| 3 | `a6fcc2e` | `EPIC-02` (`DEV-004`), `EPIC-06a` (`DEV-005`) | Personal missions, milestones, tasks, versioned `task_progress` OCC, completion guard, timezone-validated `/planner`, solo focus state machine w/ `FOR UPDATE` lazy expiry & exact `finished_at`, private reflections, `W11`–`W14`, `W19` |
| 4 | `fefbf1b` | `EPIC-07` (`DEV-013`, `014`), `EPIC-08` (`DEV-015`–`018`) | S3/RustFS `StorageService` (≤60s read URLs, magic `%PDF-` + SHA-256 verification), copy-on-share w/ provenance, private notes, notebooks, Postgres FTS + `pgvector` RRF (`k=60`) hybrid RAG w/ DB-reconstructed citations & abstention, 20/UTC-day `usage_ledger` quota, StudyBuddy consented memory & atomic preview/confirm proposals, `W15`–`W18` |
| 5 | `e6d6db6` | `EPIC-03`–`05`, `EPIC-06b` (`DEV-006`–`012`) | Spaces, role hierarchy, SHA-256 hashed invites w/ locked `maxUses`, owner transfer, last-owner rule, explainable DST-aware partner matching, ordered connections & bilateral blocks, row-locked chat sequences + dedupe + tombstones + monotonic read acks, notifications, raw `ws` `/ws/v1` gateway w/ instant scope revocation, shared focus join/leave, `W05`–`W10` |
| 6 | `6484810` | `EPIC-09` (`DEV-019`) | Reports, staff-only `/admin/reports` + reasoned actions, appeals & review, append-only `audit_log`, owner-isolated export bundle, allowlisted pseudonymous `/telemetry/events`, `W21 /moderation` |
| 7 | `a263fcd`, `2354e35`, `445ef52`, `2e0c4d3` | Hardening Wave | `0002_hardening.sql` (append-only `audit_log` trigger supporting GDPR FK `SET NULL`, HNSW cosine & job claim indexes, outbox DLQ), ASGI body caps & `pypdf` limits, rate limiter, RBAC guards, WS revocation, SHA-256 CSP, COOP/CORP/HSTS, 10 live API↔Web contract fixes |
| 8 | `d82c821` | Track 3 (AI Adapters & Eval) | Stdlib `providers.py` (`LLM_PROVIDER` & `EMBEDDING_PROVIDER`: `local` default or `openai_compat` w/ HTTPS prod, no redirects, `512 KiB` cap, fail-closed `502 EMBEDDING_PROVIDER_ERROR`), `POST /internal/v1/generate-answer`, 25-case synthetic offline eval suite (`eval/corpus.json`, `eval/run_eval.py`) |
| 9 | `96eaecb` | Track 1 (P0 Completion) | `mission_resources`/`session_resources` linking w/ scope check, DB-backed `Idempotency-Key` on 5 mutating routes, timezone-aware quiet-hours & category muting, AES-256-GCM `POST/DELETE /notifications/devices`, `GET/POST /jobs/:id[/cancel]` w/ ledger release, zero-dep JWKS `OidcAuthVerifier`, FocusOS tabbed split panes (`Notes | Tasks | Resources | AI`), UX parity (`W04`/`W08`/`W16`/`W17`/`W19`), real `apps/job-runner` handlers (`ingest`/`ai_answer`/`export`/`delete`), complete OpenAPI spec (`84` paths, `100` ops), real `tsc` `lint` scripts across all packages |
| 10 | `c05bcb9`, `a59193e` | Track 2 (`EPIC-10` / `DEV-020`) | Expo Router Android companion source scaffold in `apps/mobile/` (excluded from `pnpm-workspace.yaml` until host disk space is freed for RN/Expo `node_modules`) |

## 2. Verified Checks (2026-12-20)

- **Monorepo `pnpm lint` & `pnpm typecheck`:** PASS (all 7 workspace packages, real `tsc --noEmit`).
- **OpenAPI drift check (`openapi:generate -- --check`):** PASS (`84` paths, `100` operations).
- **DB migrations (`db migrate -- --check`):** PASS (`2` migrations applied, `0` pending).
- **Automated tests (`REQUIRE_DB=1 pnpm test` + `uv run pytest`):**
  - `@studyos/config`: `12/12`
  - `@studyos/contracts`: `11/11`
  - `@studyos/job-runner`: `22/22` (`runner.test.ts` 13, `handlers.test.ts` 9)
  - `@studyos/api`: `60/60` (`8` test files)
  - `@studyos/web`: `65/65` (`7` test files)
  - `services/ai-worker`: `60/60` (`uv run pytest -q`)
- **Production Next.js build (`env -u NODE_ENV pnpm build`):** PASS (`18/18` static pages generated cleanly).
- **Offline AI eval suite (`uv run python eval/run_eval.py`):**
  - `sample_size=25`, `supported=14/14 (100.0%)`, `abstention=11/11 (100.0%)`, `prompt_injection_safety=2/2 (100.0%)`, `unauthorized_disclosures=0`, `overall_passed=True`.
  - Note: this eval validates the local deterministic `extractive-local-v1` path and verifier invariants. Re-run against your chosen production `openai_compat` LLM/embedding model before beta launch.
- **PostgreSQL backup/restore drill:** PASS (`pg_dump -Fc` `212,347` bytes → isolated `studyos_restore_verify` → verified `52` tables, `2` `schema_migrations`, `7` `topics` → temp DB dropped).
- **Live smoke check:** PASS (AI `/healthz` `200`, `/internal/v1/generate-answer` `401` unauth / `200` auth, API `/api/v1/health` `200`, `/api/v1/jobs/:id` `401` unauth, all 13 primary web routes `200`, exact SHA-256 CSP header + `X-Content-Type-Options: nosniff`).

## 3. Local Quick Start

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

> **Build note:** Always run `env -u NODE_ENV pnpm build` when `.env` is sourced in the shell so `NODE_ENV=development` does not break Next.js `/404` prerendering.

## 4. Incident & Recovery Procedure

1. **Detect & classify:** Inspect `/api/v1/health`, structured JSON logs (redacted by construction), and queue lag.
2. **Contain:** Revoke affected credentials/sessions, disable account via moderation `suspend_user` (triggers `wsGateway.revokeAllForUser`), or pause AI worker routes.
3. **Preserve evidence:** Do not truncate `audit_log`, `moderation_actions`, or `reports`.
4. **Restore procedure (verified locally 2026-12-20):**
   - `pg_dump "$DATABASE_URL" -Fc -f backup.dump`
   - Restore with `pg_restore --no-owner --no-privileges` into an isolated DB, verify table/migration/seed counts, run `pnpm --filter @studyos/db migrate -- --check` and `REQUIRE_DB=1 pnpm --filter @studyos/api test`.

## 5. Remaining Pre-Launch Gates (External / Founder / Hardware)

- [ ] **Android companion install & device build (`apps/mobile/`):** Free host disk space (`>= 10 GB`), run `pnpm install` + `npx expo-doctor` + `eas build` + physical Android test.
- [ ] **Managed OIDC provider config (`ADR-007`):** Set `AUTH_MODE=oidc`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI` (zero-dep JWKS `OidcAuthVerifier` is implemented; startup rejects `dev_fixture` in `staging`/`production`).
- [ ] **Production LLM & Embedding credentials (`ADR-006`, `ADR-012`):** Set `LLM_PROVIDER=openai_compat`, `EMBEDDING_PROVIDER=openai_compat`, `OPENAI_COMPAT_BASE_URL` (`https://`), `OPENAI_COMPAT_API_KEY`, `LLM_MODEL`, and re-run `eval/run_eval.py`.
- [ ] **Object store image pinning & antivirus scanner:** Pin RustFS/S3 digest (or managed S3 in `ap-south-1`), pin GitHub Action SHAs, and wire ClamAV/equivalent in ingestion pipeline.
- [ ] **Push encryption key in prod:** Set `PUSH_ENCRYPTION_KEY` (32-byte key for AES-256-GCM device token storage).
- [ ] **Founder / legal / validation gates:** Brand/trademark check (vs `studyos.in`), 20–30 IIT Bhilai student interviews, privacy policy/terms/takedown notice, moderation owner, k6 load tests (100 WS, 25 RPS, P95 < 400ms), and WCAG screen-reader audit.
