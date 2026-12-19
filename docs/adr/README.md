# Architecture Decision Records (ADRs)

**Date:** 2026-12-19  
**Baseline:** Solo-Founder Vertical Alpha (`EPIC-00`–`EPIC-11`, preserving full P0 blueprint contracts)

| ADR | Decision | Status | Rationale / Tradeoff |
|---|---|---|---|
| ADR-001 | Modular monolith (`apps/api`) + isolated async `services/ai-worker` | Accepted | Strong module boundaries & single DB transaction integrity without premature microservices. |
| ADR-002 | PostgreSQL + `pgvector` as sole source of truth; Redis ephemeral + BullMQ | Accepted | ACID constraints for membership, sequences, focus timers, idempotency, and quotas. |
| ADR-003 | REST `/api/v1` + WebSocket `/ws/v1` notifications with snapshot reconciliation | Accepted | WS never carries authoritative state alone; reconnect fetches snapshots/cursors. |
| ADR-004 | Explicit `personal`/`space` scope & ACL-filtered RAG; copy-on-share resources | Accepted | Sharing a private file creates a new space-scoped record with provenance; zero cross-scope cache. |
| ADR-005 | Learning Mission as core aggregate with independent per-member progress | Accepted | Solo always works; shared mission templates never leak private reflections. |
| ADR-006 | Provider-independent LLM/embedding adapters, quotas, and citation validator | Accepted | Excerpts reconstructed from DB; missing evidence abstains; deterministic offline fakes in CI. |
| ADR-007 | Dual-client auth interface (HttpOnly cookie + CSRF on web, Bearer on mobile) + dev/test-only fixture OIDC verifier | Accepted (Vendor TBD) | Production/staging startup fails fast if dev auth adapter is enabled; managed vendor picked pre-beta. |
| ADR-008 | Defer P1/P2 (live video, Yjs, extension, iOS, Tauri OS blocking, generated media) | Accepted | Protects P0 scope & disk/infra budget; extension points documented in `04-LLD.md §10`. |
| ADR-009 | Data retention, residency, legal privacy terms, adult-only 18+ launch | Pending legal review | No birth dates stored; self-attestation + moderation/appeal queue built in P0. |
| ADR-010 | Zod schemas in `packages/contracts` as single source of truth → OpenAPI 3.1 JSON | Accepted | Shared runtime validation on server + generated typed client across web/mobile + CI drift check. |
| ADR-011 | Pure versioned SQL migrations (`db/migrations/*.sql`) with `pg` transaction runner | Accepted | Full native support for `pgvector`, partial unique indexes, `CHECK` constraints, `FOR UPDATE SKIP LOCKED`, and optional RLS without Prisma schema drift. |
| ADR-012 | Embedding dimension `D=384` for local deterministic dev/CI adapter; re-ingest table/column swap strategy for prod model | Accepted (Prod model TBD) | `embedding_model_id` is part of the unique key on `resource_chunks`, enabling safe model swaps without mixing vectors. |

## Schema Corrections Applied Over Initial Blueprint Text

1. **`ai_threads.notebook_id` nullable for `purpose = 'buddy'`**: Users can consult StudyBuddy before creating a notebook (`CHECK ((purpose = 'qa' AND notebook_id IS NOT NULL) OR purpose = 'buddy')`).
2. **`focus_sessions` scope check**: When `scope = 'mission'`, `space_id` is `NULL` on `focus_sessions` and authorization traverses `mission_id -> missions.space_id`.
3. **`audit_log` columns**: Normalized `target_type,id` typo in `04-LLD.md` to `target_type, target_id`.
4. **`invites.token_hash`**: SHA-256 hex digest of a cryptographically random 256-bit base64url token; raw token returned once on creation.
5. **Mobile workspace deferral**: `apps/mobile` starts as a documented placeholder until `DEV-020` to avoid heavy native dependencies during web/API alpha development.
