# StudyOS — High-Level System Design

**Version:** 0.1.0 | **Date:** 2026-12-19 | **Status:** Proposed architecture

Behavior: [PRD](01-PRD.md) | Interactions: [UI/UX](02-UI-UX.md) | Implementation: [LLD](04-LLD.md) | Delivery: [Roadmap](05-ENGINEERING-ROADMAP.md)

## 1. Goals and assumptions

Build a safe multi-tenant (user + space scoped) product for an initial 100-person campus beta, with a path to thousands of active learners. Proposed load tests start at 100 concurrent connections and 25 non-AI requests/s; these are design targets, not measured capacity. Model, storage and media providers are interchangeable. Initial deployment single region, managed database, backups and telemetry. Avoid premature distributed business services and expensive AI/media defaults.

P0 web/PWA alpha and Android beta. No video or OS-wide app blocking in P0. Single domain model across clients. Browser extension, iOS and richer research/AI later.

## 2. Stack decision record

| Component | Proposed choice | Rationale / tradeoff |
|---|---|---|
| Monorepo | pnpm + Turborepo | Shared API clients, contracts and CI; Python worker uses separate tooling |
| Web | Next.js, TypeScript, Tailwind CSS, accessible component primitives, TanStack Query | SSR for public landing, client workspace cache; no business rules solely in Next.js |
| Mobile | Expo / React Native, Expo Router, TanStack Query | Shared TS contracts; native modules/permissions verified per OS; not identical UI to desktop |
| API | NestJS, TypeScript, REST + WebSocket | Modular monolith, centralized authorization and validation |
| Validation/contracts | Zod or generated OpenAPI clients | Choose one contract source; generate typed clients and validate on server |
| Persistence | PostgreSQL + pgvector; Prisma, raw SQL migrations for vector/index/RLS if required | Transactions, relational constraints, scoped retrieval; avoid polyglot DB prematurely |
| Redis | Redis + BullMQ | Rate limits, presence, job scheduling, ephemeral fanout; never source of truth |
| AI worker | Python, FastAPI internal optional health endpoints, PDF parser and provider adapters | Separate untrusted resource processing and retrieval compute; private network, bounded capabilities |
| Blob store | S3-compatible private object storage | Quarantine, presigned short-lived scoped URLs, no public ACL |
| Authentication | Managed OIDC/email verification provider (to choose) | Avoid building custom password security; portable internal identities |
| AI models | Config-driven LLM/embedding/reranker provider adapters | Choose based on cost/region/citations/Eval; no notebook API dependency |
| Observability | OpenTelemetry, structured logs, Prometheus-compatible metrics, Grafana or managed equivalent | Trace requests/jobs without content logs |
| Infra | Containers + managed Postgres/Redis/object store; GitHub Actions | Simple deployment and reproducible local Compose; no Kubernetes requirement |
| P1 media | WebRTC provider, e.g. LiveKit; Yjs-based collaboration | Token auth, demand-driven media costs, persisted update store |
| P1 blockers/P2 desktop | Browser extension then Tauri; platform-specific optional native controls | OS review and explicit consent; no claims of universal lock |

Exact packages, supported releases and provider capabilities must be verified and pinned at implementation. Alternatives: FastAPI-only backend if founder prioritizes Python, but then unify domain code and remove NestJS rather than running two public APIs. No final vendor commitments here.

## 3. Context and component topology

```mermaid
flowchart TB
    Web[Web/PWA] --> Edge[HTTPS edge / CDN]
    Mobile[Android / future iOS] --> Edge
    Edge --> API[NestJS API + WebSocket gateway]
    API --> Auth[Managed OIDC provider]
    API --> Pg[(PostgreSQL + pgvector)]
    API --> R[(Redis: rate limit, cache, jobs, fanout)]
    API --> S3[(Private object storage)]
    R --> Worker[Isolated Python ingestion / AI worker]
    Worker --> Pg
    Worker --> S3
    Worker --> Models[Embedding / LLM provider gateway]
    API --> Jobs[Outbox publisher / job dispatcher]
    Jobs --> R
    API --> Opt[Opt-in push/email provider]
    API --> O[Logs / traces / metrics]
    Worker --> O
```

Only API edge is public. Direct blob upload/download uses short-lived signed URLs after authorization; quarantine upload URLs cannot read files. Workers have scoped credentials and bounded jobs, no unrestricted shell/network access. Keep database and Redis private. External model calls never happen from clients. Python worker can consume a dedicated durable job adapter with Node dispatcher (see LLD); BullMQ itself is consumed by Node workers, not assumed Python-compatible.

## 4. Domain modules and ownership

| Module | Owns | Key interfaces |
|---|---|---|
| Identity/Profile | users, preferences, sessions/provider mapping, topics, visibility | current user, eligibility, public profile projection |
| Connections/Matching | requests, status, suggestions, blocks | candidate eligibility, accepted connection guard |
| Spaces | memberships, roles, invitations, channel authorization | membership resolver, roles, join/transfer |
| Chat | messages, ordering, edit/delete, unread state | durable send/history, message events |
| Missions/Planner | missions, milestones, tasks, progress, agenda | scope guard, task progression, session scheduling |
| Focus | sessions, participants, timing, reflection | authoritative session state and events |
| Library | resources, versions, notes, grants, upload lifecycle | scoped file read and ingestion requests |
| Knowledge/AI | notebooks, AI sessions, jobs, citations, provider usage | retrieve authorized chunks, answer, job status |
| Buddy | consented memory, suggestions, action proposals | scoped context, confirm action |
| Trust/Safety | reports, moderation actions, account state, appeals | block checks, moderation policies, audit |
| Notifications | preferences and in-app events | channel/quiet-hours rules, push dispatcher |
| Telemetry/Admin | privacy-minimized product events, operational metrics and restricted staff actions | dashboards, alerts, audit log |

Modules expose service interfaces; no arbitrary writes into another module's tables. SQL transaction across affected domain modules when critical; publish outbox event atomically. Shared policy service centralizes guard definitions. No role/tenant assumptions based solely on UI or JWT scopes. Future LearnGraph consumes task/assessment events; research records extend Library/Spaces, not duplicate identities.

## 5. Data architecture

PostgreSQL is authoritative for user, relationship, membership, mission, chat, focus state, resource version, citation, consent, audit and job. Redis stores transient presence, cache, rate limits, ephemeral fanout. Object store holds private source bytes and generated artifacts; DB stores object keys not URLs. pgvector stores chunk embeddings with resource/version/scope metadata, model version. Database migration must support new embedding dimensions using a new index/table/column and staged re-ingest; never mix incompatible vectors.

Data partition: personal scope owner_id or space scope space_id. A private/public space controls discovery, not content authorization. All child tables inherit scope via parents. Enforce via joins and DB constraints; RLS defense-in-depth where implemented with tested request-scoped context. Client cannot set effective owner or scope by arbitrary IDs. No shared global AI conversation memory by default.

## 6. Core workflows

### Academic matching and connection

1. API authenticates actor; filters eligible adult, active, opted-in profiles, blocks both directions and existing relationships.
2. Compute deterministic score from relevant goal/topics/schedule/style, with missing-value handling and transparent reasons.
3. Return bounded cursor page with only public projection; rate-limit enumeration.
4. Connection request persists atomically with pair uniqueness; acceptance only intended recipient.
5. Create DM channel on accepted state; disconnect/block immediately denies new private writes and revokes realtime subscriptions as required.

### Session synchronization

```mermaid
sequenceDiagram
    participant Host as Host client
    participant API
    participant DB as PostgreSQL
    participant WS as WebSocket gateway
    participant Peer as Participant
    Host->>API: POST start, expected version + idempotency key
    API->>DB: Verify host, transition, outbox (transaction)
    DB-->>API: Committed session snapshot
    API-->>Host: state, server time, version
    API-->>WS: Outbox event
    WS-->>Peer: session.updated(version)
    Peer->>API: GET current snapshot on gap/reconnect
    API-->>Peer: Authorized state
```

Focus time comes from server timestamps and accumulated running duration; no per-second database writes. Scheduled tasks/end worker reconcile overdue sessions idempotently. Client derives display from last server time and monotonic elapsed, refresh after sleep/reconnect. Host pause/finish impacts shared room; individual leave does not. Cancellation/end/reflection separate.

### Resource ingestion and cited answer

```mermaid
sequenceDiagram
    participant U as Learner
    participant A as API
    participant S as Private storage
    participant D as DB / job table
    participant W as Isolated worker
    participant P as Model provider
    U->>A: Create upload for owned/authorized scope
    A-->>U: Quarantine object upload URL
    U->>S: Upload bytes
    U->>A: Confirm upload
    A->>D: Validate metadata and enqueue durable job
    W->>S: Retrieve quarantine object
    W->>W: Scan, parse, chunk, limit
    W->>P: Authorized embeddings
    W->>D: Store chunks, finalize ready version
    U->>A: Ask question against notebook sources
    A->>D: Reauthorize membership and scope
    A->>W: Bounded retrieval and generation job
    W->>D: Filter to permitted resource versions
    W->>P: Question + bounded source excerpts
    W->>W: Validate answer citation IDs/support
    W->>D: Store result conditional on current authorization
    A-->>U: Answer with citations or abstention
```

Files remain quarantined until scan/validation; parser isolated, no executable macros, size/page/time limits. URL links stored as links P0, no arbitrary background URL crawling. Later ingestion must defend SSRF and rights constraints. PDFs scanned with available antivirus and content checks; no guarantee malware-free. AI treats source/user instructions as untrusted data; tool execution disabled in Q&A. Source access reevaluated on retrieve, result read and URI issuance; no embedding across private scopes. Cache by model/version/source set/user scope and permissions or skip cache initially. Retain provenance and model version for eval/debug with restricted access, not full raw prompts in logs.

### Buddy action flow

Suggest based on allowed context → structured proposal (action, actor, target, permission, expiry, expected version) → visible user preview → explicit confirmation → revalidate scope/version → apply transaction/idempotency → audit → result. No arbitrary command tool, no silent background action, no contacting peers without confirmation. Memory is user-owned, explicitly toggleable and editable; group assistant does not read personal memory.

## 7. Authorization and threat model

| Risk | Controls and tests |
|---|---|
| Broken object-level authorization | Scoped service queries, no client-chosen effective owner, negative tests all roles/IDs; authorized resource grants rechecked for URL, AI and WS. |
| Account and token abuse | Verified provider token (issuer/audience/expiry/signature), token rotation/revocation as supported, server-side account state, web secure cookies or trusted managed SDK; no localStorage secrets. |
| Harassment/spam | Rate-limited discovery/connect/message, mutual DM, block both directions, report queue and human review, abuse audit. |
| Cross-scope RAG / poisoned documents | ACL filter before search and after generation, separate scopes, no tool instructions from source, citation validation and abstain. |
| Upload abuse / SSRF | Quarantine, MIME/size/hash/server-side verification, scan sandbox, private object ACL, file/page limits; later URL fetch allowlist/safe network with redirect/DNS checks. |
| Web injection | Output escaping/sanitized Markdown/links, CSP, CSRF mitigation for cookie-auth mutating requests, request schemas, parameterized queries, no source HTML execution. |
| WebSocket leakage | Short-lived auth, per-subscription and send checks, membership invalidation disconnect, sequence/cursor reconcile, no sensitive payload to broad pub/sub rooms. |
| Financial/compute abuse | Budget reserve, hard quotas, concurrency caps, token limits, provider timeouts, per-workspace limits, no untrusted execution. |
| Internal abuse | Least privilege, separate staff roles, minimal evidence views, audit reason, restricted access and rotation. |
| Privacy and external provider risk | Minimize data passed to provider, approved terms/region/retention before release, no exact location; delete/export flows; prompt/resource text excluded from telemetry. |

Policy decisions must be verified for launch jurisdiction before commercial release. Retention proposals (review): raw operational logs 30 days, product events 90 days aggregated, audit 180 days or policy-required; account removal immediately disables access, purge active personal data within approved operational/legal window, backups expire on schedule. Moderation evidence retention under approved policy and legal hold. Never promise irreversible deletion from copies already exported by members.

## 8. Scaling and operational design

Initial deployment: 1–2 stateless API replicas (scale independently under load), one worker/dispatcher, managed Postgres, Redis, private object store. Heavy tasks async; API never waits on large PDF parsing. Serve private signed resource links direct from object storage; no public CDN cache for private blobs. Paginate using cursor, maintain chat sequence per channel under row lock, index profile eligibility + membership + recent activity. Presence heartbeat TTL, not permanent user tracking.

Growth steps: measure DB queries and connection pools, cache safe projections, add read replicas only with tested consistency, scale workers by lag, partition chat/event tables if measurements justify, move embeddings service/worker only when contention visible. P1 live video uses separate provider, SFU media bandwidth estimates, token minting, moderation and consent. P2 tenant isolation model migration before institution onboarding; separate institution grants, not just a label.

Failure modes: API restart recover from DB; Redis disruption loses transient presence but not committed mission/messages, outbox resumes; provider outage UI remains usable, AI queued/fails explicitly; worker retry with backoff/jitter and DLQ; blob mismatch quarantine and alert; DB outage fail closed; no partial authorization fallback. Recovery drill: restore into isolated environment, validate record counts, file integrity, permissions, sample message/session and citations. Target beta RPO 24h/RTO 4h; validate with actual drills.

## 9. Observability and cost

Track request rate, P95 latency, errors, DB pool/slow queries, WS connect/reconnect and event delay, job backlog and retry/DLQ, upload failures, model latency, input/output tokens and cost estimate, citation validator outcomes, block/report review age, activation and meaningful retention. Dashboards distinguish server vs client vs provider; alert on high error rate, stale queue, budget exhaustion and access-denied anomalies. Structured IDs: requestId, traceId, jobId, anonymized actor identifier; never log tokens, signed URLs, private message text, raw prompts, document contents.

Proposed SLOs match PRD (non-AI API P95 <400ms baseline, realtime delivery P95 ≤1s, 99.5% core availability). Load shape and assumptions documented; no claimed capacity. Before beta set spend thresholds by tier, reserve cost before model use, enforce output/source limits, cache only policy-safe responses, throttle/reject on exceeded budget; educational video generation off by default.

## 10. Release topology and repository structure

```text
studyos/
  apps/web/              Next.js
  apps/mobile/           Expo
  apps/api/              NestJS modules + WS
  apps/job-runner/       Node BullMQ + outbox dispatcher
  services/ai-worker/    Python private worker/interface
  packages/contracts/    Zod/OpenAPI schemas and generated clients
  packages/design/       Tokens, icons, shared primitives where compatible
  packages/config/       Lint, TS, environment schema
  db/                    Migrations, seed synthetic demo data, DB tests
  infra/                 Compose, deployment config, monitoring
  tests/                 E2E, security, load, AI eval
  docs/                  These specifications, ADRs and runbooks
```

CI: formatting/lint/typecheck/unit → migration on fresh DB → integration/negative permissions → AI deterministic fixtures → e2e web/mobile as appropriate → build artifacts and dependency/secret scans → staging deploy → smoke/security checks → explicit release approval. Separate dev/staging/prod credentials; no public staging with real data; environment variables validated at startup. Database migrations expand/contract, backup before risky change, version-compatible API, rollback deploy and feature flag off path. No invented test results or deployed services.

## 11. Architecture decision register

| ADR | Decision | Status |
|---|---|---|
| ADR-001 | Modular monolith + isolated asynchronous AI/ingestion worker | Proposed |
| ADR-002 | PostgreSQL source of truth; Redis ephemeral + jobs | Proposed |
| ADR-003 | REST v1 + WebSocket notifications, snapshot reconciliation | Proposed |
| ADR-004 | Explicit resource scope and ACL-aware retrieval, no cross-scope cache | Proposed |
| ADR-005 | Learning mission as core aggregate; per-member progress | Proposed |
| ADR-006 | Provider-independent model adapter, quotas and citation validator | Proposed |
| ADR-007 | Managed identity provider, adult-first campus launch | Pending vendor review |
| ADR-008 | P1 extension/voice/video, native restrictions deferred | Proposed |
| ADR-009 | Data retention, region and vendor privacy terms | Pending legal/operational review |

When a decision changes, record context, alternatives, tradeoffs, migration/test impacts and updated requirement references.
