# StudyOS — Low-Level System Design

**Version:** 0.1.0 | **Date:** 2026-12-19 | **Status:** Implementation contract, proposed

[PRD](01-PRD.md) | [UI/UX](02-UI-UX.md) | [HLD](03-HLD.md) | [Roadmap](05-ENGINEERING-ROADMAP.md)

This document defines the first implementation baseline, not executable migrations or a complete OpenAPI document. Generate reviewed schemas and migrations in each vertical slice. Do not blindly execute illustrative SQL. IDs below are UUIDs unless stated otherwise, timestamps UTC timestamptz, clients use ISO-8601; enum names are lowercase; every entity includes created_at and updated_at where mutability applies. Soft delete or tombstone where policy requires reference integrity; actual purge workflow separately defined.

## 1. Relational schema

### Identity, relationships and spaces

| Table | Fields (key columns and constraints) |
|---|---|
| users | id PK, external_issuer + external_subject unique, normalized_email unique if verified/provider policy permits, status active/suspended/deleting/deleted, adult_attested_at, terms_version, terms_accepted_at, deleted_at |
| profiles | user_id PK/FK users, display_name, avatar_resource_id nullable (owned image), university_label nullable, field_of_study nullable, declared_level enum, bio length-limited, timezone IANA, style enum, discoverable boolean DEFAULT false |
| profile_goals | id PK, user_id FK, goal_type enum, title, intent, active, visibility private/discoverable |
| topics | id PK, slug unique, label, discipline, parent_id nullable (no cycles) |
| profile_topics | user_id FK, topic_id FK, declared_level, PK(user_id,topic_id) |
| profile_languages | user_id FK, language_tag BCP-47, PK(user_id,language_tag) |
| availability_windows | id, user_id FK, weekday 0–6, local_start, local_end, timezone, CHECK(start < end); split overnight; private exact windows |
| preferences | user_id PK, notification_json, quiet_hours_json, theme, memory_consent boolean DEFAULT false, timezone |
| connections | id, user_low_id + user_high_id (ordered unique pair, CHECK low < high), requester_id in pair, status pending/accepted/declined/cancelled/disconnected, version, updated_at |
| blocks | blocker_id, blocked_id, created_at, PK pair, CHECK distinct |
| spaces | id, owner_id FK, title, slug unique, description, rules, visibility public/private, join_policy open/invite/approval, status active/closed, version |
| space_members | space_id FK, user_id FK, role owner/admin/moderator/member, status active/left/removed/banned, joined_at, PK pair; partial unique active owner per space; transaction maintains spaces.owner_id |
| invites | id, space_id FK, token_hash unique, created_by, expires_at, max_uses CHECK >0, uses, revoked_at, intended_user_id nullable; only hashed token persisted |
| join_requests | id, space_id, user_id, status pending/approved/declined/cancelled, reviewed_by, reviewed_at; partial unique pending per pair |
| channels | id, space_id nullable, connection_id nullable, type discussion/resources/dm, title, next_sequence bigint DEFAULT 1, status active/closed, CHECK exactly one parent; unique DM per connection |
| channel_reads | channel_id, user_id, last_read_seq bigint, PK pair; monotonic advance only |
| messages | id, channel_id, author_id, sequence bigint, client_message_id UUID, body_text, edited_at, deleted_at, revision, UNIQUE(channel_id,sequence), UNIQUE(channel_id,author_id,client_message_id) |
| notifications | id, user_id, type, object_type, object_id, read_at, payload_minimal jsonb, expires_at; no private message snippet by default |
| push_devices | id, user_id, provider_token encrypted, platform, active, last_seen_at; access restricted |

### Missions, tasks, sessions, planner

| Table | Fields / invariants |
|---|---|
| missions | id, scope personal/space, owner_id FK, space_id nullable, title, description, outcome, status draft/active/completed/archived, start_at, due_at nullable, version; CHECK space if scope=space, otherwise null |
| mission_members | mission_id, user_id, status active/left, joined_at, PK; require active space membership for space mission, owner only for personal |
| milestones | id, mission_id, title, order_index, due_at nullable, required boolean, UNIQUE(mission_id,order_index) |
| tasks | id, milestone_id, title, description, order_index, due_at nullable, required boolean, version |
| task_progress | task_id, user_id, state todo/in_progress/done, completed_at nullable, version, PK; no status updates for others |
| session_events | id, session_id, event_type, actor_id, session_version, timestamp, unique(session_id,session_version) |
| focus_sessions | id, creator_id, scope personal/space/mission, space_id nullable, mission_id nullable, title, goal, state scheduled/running/paused/completed/cancelled, planned_start_at, duration_seconds CHECK 60..14400, started_at nullable, running_since nullable, accumulated_seconds >=0, finished_at nullable, version; exactly matching scope FK, not both |
| session_participants | session_id, user_id, joined_at, left_at, completion_state joined/left/reflected, individual_goal, reflection_private, self_report enum nullable, PK pair |
| session_attendance_segments | id, session_id, user_id, joined_at, left_at NULL while present; partial unique open segment per session/user; reconnect does not invent attendance |
| mission_resources | mission_id, resource_id, added_by, PK pair; check resource scope eligible for all mission viewers before link, personal resource must be explicitly shared first |
| session_resources | session_id, resource_id, added_by, PK pair; same scope rule as mission_resources |

A public mission is not a separate unrestricted access scope. Discoverable space metadata may include mission summaries explicitly approved for discovery; detailed tasks/resources require membership and mission access. Owner of personal mission is its only member. Joined space mission members can update only their own progress; space staff can update shared mission definitions per policy.

### Resources, notebook and AI

| Table | Fields / invariants |
|---|---|
| resources | id, uploader_id, scope personal/space, space_id nullable, title, kind pdf/link/image, source_url nullable, lifecycle pending_upload/scanning/processing/ready/rejected/deleted, current_version_id nullable, deleted_at, CHECK scope-parent consistency |
| resource_versions | id, resource_id, version_num, storage_key unique nullable (link has no bytes), mime, size_bytes, sha256, state, page_count nullable, extraction_model, created_at, UNIQUE(resource_id,version_num); immutable once ready |
| resource_chunks | id, version_id FK, chunk_index, page_start/page_end nullable, char_start/end nullable, heading, text, embedding vector(D), embedding_model_id, UNIQUE(version_id,chunk_index,embedding_model_id); D chosen and pinned when model selected |
| private_notes | id, author_id, resource_id nullable, page_number nullable, mission_id nullable, body, version; only author, require current source access for linked source display |
| notebooks | id, owner_id, scope personal/space, space_id nullable, title, version; private or shared by explicit creation |
| notebook_resources | notebook_id, resource_id, pinned_version_id nullable, added_by, PK pair; enforce scope eligibility, no hidden personal sources in shared notebook |
| ai_threads | id, owner_id, notebook_id, purpose qa/buddy, created_at; P0 Q&A conversation personal; notebook can be shared |
| ai_messages | id, thread_id, role user/assistant, content, answer_status grounded/abstained/failed nullable, model_id, prompt_version, job_id nullable unique, created_at |
| ai_citations | id, message_id, chunk_id, version_id, page_range, excerpt_hash, ordinal; references exact evidence/version |
| jobs | id, type ingest/ai_answer/export/delete, requested_by, input_refs jsonb, state queued/running/succeeded/failed/cancelled, attempt, max_attempts, lease_until, worker_id, error_code, reserved_cost_units, created_at, finished_at; dedupe key unique per type/scope |
| usage_ledger | id, user_id, job_id, provider_model, operation, input_tokens, output_tokens, reserved_units, actual_units, status reserved/settled/released, unique(job_id); transaction + daily budget counters |
| buddy_memory | id, user_id, key, value_json, source_ref nullable, consent_version, updated_at, expires_at nullable, UNIQUE(user_id,key); inspect/delete individually |
| buddy_proposals | id, user_id, action_type, input_json, expected_version nullable, expires_at, status proposed/applied/rejected/expired, result_ref nullable; actor confirmation required |

P0 sharing a private resource creates a new space-scoped resource/version with explicit consent and provenance; do not mutate private record into shared scope silently. Physical blob dedupe is optional, not needed in P0; if used, references and purge must remain scoped and reference-counted. For revocation, prevent new signed URLs and AI reads immediately; previously downloaded copies or unexpired signed URLs may persist briefly. Use short URL TTL (proposal ≤60 seconds) and application proxy if stronger immediate revocation required. Store message citations and re-check current source access when rendering or reading.

### Security, audit, infrastructure

| Table | Fields / invariants |
|---|---|
| reports | id, reporter_id, target_type user/message/space, target_id, reason, context_note, status open/in_review/resolved/dismissed, assigned_to nullable, resolution_reason nullable, review timestamps; restricted evidence snapshots stored separately if necessary |
| moderation_actions | id, moderator_id, report_id nullable, action_type, target_type, target_id, reason, before_state_minimal, after_state_minimal, created_at |
| appeals | id, requester_id, action_id, explanation, state pending/reviewed, resolution, reviewer_id |
| audit_log | id, actor_id nullable, action, target_type,id, scope metadata, reason nullable, request_id, created_at; append-only restricted write/read |
| idempotency_keys | actor_id, operation, key, request_hash, status, response_ref/payload minimal, expires_at, PK triple; same key/different hash -> 409 |
| outbox | id, type, aggregate_type, aggregate_id, scope, sequence/version nullable, payload_minimal, created_at, published_at NULL, attempts |
| analytics_events | id, subject pseudonymous, event_type, safe dimensions, timestamp, schema_version; no raw text/URL contents |
| data_requests | id, user_id, type export/delete, state pending/processing/complete/failed, requested_at, completion_at, export_object_key nullable, expiry |

Illustrative constraint:

```sql
ALTER TABLE resources ADD CONSTRAINT resource_scope_check
  CHECK ((scope = 'personal' AND space_id IS NULL)
      OR (scope = 'space' AND space_id IS NOT NULL));
CREATE UNIQUE INDEX messages_channel_seq_uq ON messages(channel_id, sequence);
CREATE INDEX messages_channel_seq_desc ON messages(channel_id, sequence DESC);
CREATE INDEX active_space_member_by_user ON space_members(user_id, space_id)
  WHERE status = 'active';
CREATE INDEX chunks_by_version ON resource_chunks(version_id, chunk_index);
CREATE INDEX focus_due_idx ON focus_sessions(state, planned_start_at);
CREATE INDEX unpublished_outbox_idx ON outbox(created_at) WHERE published_at IS NULL;
```

Also index connections by each endpoint/status, blocks by blocked_id, space discoverability, profile_topic inverted lookup, task_progress per user, mission membership, resource current/version, reports by status/created_at, jobs by state/lease. Foreign-key delete policy explicit per table: cascade child ephemeral rows where safe; restrict source versions with citations until tombstone/purge policy runs; do not cascade away moderation/audit records required by approved retention. Use transaction-checked role invariants. HNSW/IVFFlat only once measured; for small corpora exact filtered search may be safer and sufficient. No model dimension guessed.

## 2. Access policy

Server builds actor from verified auth token and active user account. Cookies: same-site Secure HttpOnly, CSRF protection for state changes; mobile managed SDK protected storage, refresh rotation as provider supports. No trust in caller-supplied actor id, role, tenant or AI tool input.

| Operation | Required policy |
|---|---|
| Read discoverable profile | Active adult opted-in target, actor not blocked either direction; public fields only |
| Send connection | Same eligibility, rate limit, pair not accepted/pending conflicting, no blocks |
| Accept connection | Intended recipient, pending, no blocks |
| Direct chat read/send | Active accepted pair, no block; disconnected behavior denied by default |
| Read space directory | Public active metadata only; never content |
| Read/post space channel | Active member; channel active; staff/member rights; hide blocked users' messages when applicable; no exposure via event payload |
| Manage roles/remove | Owner/admin within role hierarchy; owner transfer owner only; last owner preserved |
| Read mission detail | Personal owner or active space member authorized for mission; private progress author only unless explicitly shared in later policy |
| Update personal task progress | Active mission participant; own state only |
| Start/pause/finish shared session | Creator/authorized host, currently authorized scope, version matches; individual leave separately |
| Read resource bytes/chunks | Personal owner or active authorized space member; resource/version ready as appropriate |
| Share source | Owner/uploader with permission, destination active and allowed; user confirms |
| AI notebook query and answer | Actor owns thread, authorized notebook and exact sources; re-check every cited source at read |
| Read personal memory | Owner; memory consent for processing; revoke immediately |
| Moderate | Dedicated platform staff role, action scoped to assigned queue/authority, audit reason; no implicit blanket file/chat access |

Implement one policy module taking actor + resource relationship resolved server-side. Deny if missing; avoid existence leaks with generic 404 for inaccessible resource, 403 for known forbidden action as appropriate. Each endpoint and WS subscription must call guard. For worker jobs preserve actor/source/version and guard when obtaining work and before result commit. Authorization revocation signals invalidate realtime subscriptions; gateway also checks recipient eligibility before emitting. DB RLS where adopted is additional defense, not sole policy. Test all cross-scope combinations.

## 3. REST contract

Base `/api/v1`, JSON, OpenAPI generated and checked in CI. Cursor pagination: opaque cursor encodes stable sort key + ID and optional filter hash; default limit 20, max 100, capped discovery lower if needed. Return `data` and `nextCursor` where paginated. Writes that create or mutate critical resources accept Idempotency-Key; optimistic concurrency use expectedVersion where specified (409 on mismatch); status codes 200/201/202, 400 malformed, 401 unauthenticated, 403 forbidden action, 404 missing/inaccessible, 409 conflict, 413 size, 422 invalid state, 429 rate/quota, 503 unavailable. Consistent error envelope:

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "This item changed. Refresh and try again.",
    "requestId": "req_example",
    "details": {"currentVersion": 4}
  }
}
```

Do not include unauthorized ids, internal messages, source chunks or secrets in errors.

| Method/path | Request / policy | Response / behavior |
|---|---|---|
| POST /auth/bootstrap | verified managed identity token, adult attestation, terms version | Internal user + onboarding status, idempotent |
| GET /me; PATCH /me/profile | actor, validated profile fields | own profile; public projection separate |
| PATCH /me/preferences | own prefs, discoverable/consent toggles | updated prefs, invalidation |
| POST /me/data-requests | export/delete, step-up if required | 202 job; deletion disables account immediately after authenticated confirmation |
| GET /discover | topic/goal/style/availability filters + cursor | eligible projections + reasons; no private windows |
| GET /connections | direction/status filters | actor's connections |
| POST /connections | targetUserId, optional academic intro, idempotency | pending or existing legitimate state |
| POST /connections/:id/actions | accept/decline/cancel/disconnect, expectedVersion | state/version; DM created on accept |
| POST /blocks; DELETE /blocks/:userId | target user, actor | block/unblock; no auto reconnect |
| GET /spaces | mine/discover; cursor | authorized summary |
| POST /spaces | title, purpose, visibility, joinPolicy, rules | space, owner membership, default channels |
| GET /spaces/:id | authorized detail | scope-specific view |
| POST /spaces/:id/join | invite token or public policy | active membership or pending |
| POST /spaces/:id/invites | expiry, maxUses, optional target | raw token returned once, hash stored |
| POST /spaces/:id/join-requests/:id/actions | approve/decline, authorized staff | membership update |
| PATCH /spaces/:id/members/:userId | role/status, expected version or guarded transaction | policy transition |
| POST /spaces/:id/transfer; POST /spaces/:id/leave; POST /spaces/:id/close | target, leave or close; owner rules | atomic membership result |
| GET /spaces/:id/channels; POST /spaces/:id/channels | role policy, name/type | authorized channels |
| GET /channels/:id/messages | beforeSeq/afterSeq cursor | messages in seq order, block-filtered |
| POST /channels/:id/messages | clientMessageId, plain body, idempotency | 201 persisted server id/seq; duplicate returns original |
| PATCH /messages/:id; DELETE /messages/:id | owner/staff where allowed, expected revision | update or tombstone + event |
| PUT /channels/:id/read | lastReadSeq | max monotonic acknowledgement; limit to visible channel seq |
| GET /missions; POST /missions | filters or title/scope/outcome/dates | authorized list/create |
| GET /missions/:id; PATCH /missions/:id | authorized; expected version | mission definition + own progress |
| POST /missions/:id/join; POST /missions/:id/leave | authorized active membership | participant state |
| POST /missions/:id/milestones | template editor, title/order/due/required | milestone |
| POST /milestones/:id/tasks | editor, task fields | task |
| PUT /tasks/:id/progress | actor's state, expectedVersion; create initial version 0 | own progress, server-derived completion |
| POST /missions/:id/resources | resourceId, authorized sharing scope | link or 422 scope mismatch |
| GET /planner | from/to range, timezone | authorized due tasks/sessions |
| GET /sessions; POST /sessions | filters or scope, duration, planned start, goal | snapshot/version/serverTime |
| GET /sessions/:id | authorized member/host | snapshot and own participant details |
| POST /sessions/:id/join; POST /sessions/:id/leave | participant policy, idempotent | own participant state |
| POST /sessions/:id/actions | start/pause/resume/finish/cancel expectedVersion | updated server snapshot |
| PUT /sessions/:id/reflection | own outcome/reflection, idempotent | own recap; no other member text |
| POST /resources/uploads | fileName, mime, declaredSize, intended scope, idempotency | resourceId, immutable uploadKey + presigned PUT/POST, expiry |
| POST /resources/:id/complete-upload | resource/version attempt, declared checksum optional | 202 job after metadata check; never trust declared checksum |
| POST /resources/links | URL (http/https only), title, scope | link record, no fetch |
| GET /resources; GET /resources/:id | optional scope/status filters | server-authorized metadata |
| POST /resources/:id/read-url | current source/version access | short-lived read URL or 404 |
| POST /resources/:id/share | destinationSpaceId and confirmation | new explicitly shared resource |
| DELETE /resources/:id | authorized owner/staff per policy | tombstone, deny subsequent read, queue purge |
| GET /resources/:id/notes; POST /resources/:id/notes | actor-own only | personal notes |
| PATCH /notes/:id; DELETE /notes/:id | actor, expectedVersion | saved or deleted |
| GET /notebooks; POST /notebooks | authorized scope | notebook |
| PUT /notebooks/:id/resources | source IDs, versions, expectedVersion | validated source membership |
| POST /notebooks/:id/threads | authorized notebook | personal thread |
| POST /threads/:id/messages | question, chosen source versions, idempotency | 202 ai job, progress link |
| GET /threads/:id/messages | actor-owned thread, current source auth | visible messages/citations or unavailable placeholder |
| GET /jobs/:id; POST /jobs/:id/cancel | actor/job policy | state/result or cancellation |
| GET /buddy/memory; PATCH /buddy/memory/:key; DELETE /buddy/memory/:key | own authorized memory | inspect/edit/delete |
| POST /buddy/suggestions | prompt/context selection | structured suggestion/proposal (not action) |
| POST /buddy/proposals/:id/confirm | actor, expected version, idempotency | explicit action applied or conflict/expired |
| GET /notifications; PUT /notifications/:id/read | actor-owned | read status |
| POST /notifications/devices; DELETE /notifications/devices/:id | own device/token consent | register/revoke |
| POST /reports | targetType/Id, reason, optional context | limited acknowledgement |
| GET /admin/reports; POST /admin/reports/:id/actions | staff permission + audit reason | minimal evidence/status and action |
| POST /appeals | owned action, explanation | appeal record |

P0 thread answers returned via polling on /jobs/:id and optional WS job.updated; no need to claim token streaming until implemented with safe citation verification. Later may stream drafts visibly unverified; final validated result is authoritative.

### Example session snapshot

```json
{
  "id": "c2bcac06-cc31-4bf4-a6d1-57bfa1283d12",
  "state": "running",
  "durationSeconds": 1500,
  "accumulatedSeconds": 300,
  "runningSince": "2026-12-19T05:30:00Z",
  "serverTime": "2026-12-19T05:32:00Z",
  "version": 3
}
```

Remaining at server time = max(0, durationSeconds - accumulatedSeconds - elapsedSinceRunning); runningSince null when paused/completed; completed display 0 for timer expiry, early-finish recap shows actual elapsed.

### Example grounded answer

```json
{
  "status": "grounded",
  "answer": "The defined invariant is maintained after each round [1].",
  "citations": [
    {"ordinal": 1, "resourceId": "c86eaf77-afae-4a9c-87ba-b8bec1a58da8",
     "versionId": "1ecb2b3e-532e-4326-a69e-a63a846635d2",
     "chunkId": "3b86dd5a-ff2b-4d24-8ab3-a70ca018ea23",
     "pageStart": 9, "pageEnd": 9, "excerpt": "Illustrative source excerpt."}
  ]
}
```

Illustration only; real evidence must be checked against source. Insufficient evidence returns status abstained, no invented citations and concise guidance.

## 4. State machines and concurrency

| Aggregate | Transitions / guard |
|---|---|
| Connection | pending → accepted/declined by recipient; pending → cancelled by requester; accepted → disconnected by either; blocked overrides and disables DM. Declined/cancelled/disconnected new request only after rate/cooldown policy; never resurrect automatically. |
| Space | active → closed by owner or authorized platform action; transfer owner atomically; archived/read-only policy explicit. |
| Invite | valid until expiry/revocation/uses limit; redeem under row lock, membership creation and use increment same transaction. Existing active member redemption no added use. |
| Mission | draft → active → completed → archived; authorized editor. Individual progress done may reopen before completed policy; no counter drift; completed aggregate requires defined required tasks and explicit owner completion, not every participant completing. |
| Focus | scheduled → running → paused → running → completed; scheduled → cancelled; running/paused → completed by host early or expiry; cancel only before start. Completion terminal. |
| Resource | pending_upload → scanning → processing → ready; any nonterminal → rejected; explicit retry creates new version attempt; ready → deleted tombstone. |
| Job | queued → running → succeeded/failed/cancelled; retry with backoff while attempts remaining; lease expiration allows reclaim; attempt/lease token fences late commits; cancel flag respected (provider cost may already incurred). |
| Proposal | proposed → applied/rejected/expired; confirm atomically, idempotent; current permission/version must match. |

Chat ordering: lock channel row, allocate next seq, insert message and outbox in transaction, uniqueness ties client message ID to server message. Retry lookup returns prior ack or conflict if request content differs. Edit/delete publishes new message revision, not new sequence; history can include tombstone. Outbox leased or SKIP LOCKED dispatcher; delivery at-least-once, event id dedupe. Read afterSeq; client reconciles gaps even if gaps arise from blocked/deleted messages. Filtered history includes safe high watermark; never infer unauthorized message metadata.

Consistency: use DB transactions for connection acceptance + channel creation, invite redeem + membership, host transition + outbox, idempotent task completion. Avoid distributed locks for core invariants. Unique constraints are final defense. Client optimistic writes optional; server wins on conflict; refresh and let user resolve note/task conflicts.

## 5. Matching algorithm (P0 explainable baseline)

Candidate constraints: active adult, discoverable opt-in, shared permitted language if user requires, filter selected topics/goal, no bilateral block, not self, no accepted/pending connection, cooldown and abuse restrictions; apply before scoring. Use public topic/goal attributes or private overlapping availability calculation with no raw private schedule emitted.

Proposed weights (tune via validation): topic 0.35, goal 0.30, availability 0.20, style 0.10, language 0.05. Topic score Jaccard of selected topic IDs; goal exact goal category 1, semantically related manual taxonomy 0.5, otherwise 0; availability min(1, weekly overlap minutes/120) expanded using IANA timezone for next 7 days including DST; style match 1, compatible neutral category .5; language overlap ratio. Missing features excluded and remaining weights renormalized, provided enough signals; no meaningful common goal/topic → do not label strongly compatible. Avoid age/gender/appearance/ethnicity signals. Use deterministic tie breaker (candidate id or daily seeded shuffle), cursor stable per candidate snapshot/filter. Explain top 1–3 evidence signals without sensitive detail and avoid fake precision; label compatibility categories, not a validated percentage.

```text
for candidate in eligible_candidates:
  signals = compute_signals(actor, candidate)
  known = signals.with_available_values()
  if not known or no_academic_overlap: rank_as_low_or_exclude
  score = sum(w[i] * s[i] for i in known) / sum(w[i] for i in known)
  attach reason codes for strongest permitted signals
sort descending score, stable tie-breaker; bound page
```

Evaluate: accepted connections, resulting sessions, cancellation/no-show, user-reported relevance, diversity of exposure, blocks/reports. A/B only consented/minimized event collection, no addictive engagement target. Cold start suggests seeded groups/missions and invite link; no fabricated partners.

## 6. Focus timing and offline semantics

Server calculates elapsed = accumulated_seconds + max(0, now-running_since) if running; clamp at duration. On pause set accumulated to elapsed, running_since null, version+1. Resume sets running_since=server now. Worker scheduled reconciliation and GET lazy reconciliation mark overdue running sessions completed once, transaction with event; terminal states immutable. Deadline computed from session duration minus accumulated; scheduler may be late, effective finished_at equals intended expiry when expired automatically, not delayed worker wall time. Host finish records actual elapsed; participant can leave without affecting room. Attendance uses joined segments and intersections with running intervals, if later used as participation evidence; timer alone not proof of mastery.

Client calibrates on response serverTime, uses monotonic clock to display estimate, resync on foreground/reconnect. When offline: show stale badge, locally save private note draft, queue supported idempotent writes only with visible pending; critical role changes/sharing/host transitions require online confirmation. Persist drafts safely with OS/browser storage privacy; clear on logout where appropriate.

## 7. Real-time event protocol

WebSocket /ws/v1 after authenticated handshake with short-lived proof; do not put long-lived tokens in query strings/logs. Client commands subscribe/unsubscribe with scope IDs. API validates every scope and account status. Gateway emits event metadata and authorized payload only. Heartbeats proposal 25 sec, presence TTL 60 sec; connection backoff exponential-jitter cap 30 sec; do not expose precise last-seen without permission.

```json
{
  "type": "session.updated",
  "eventId": "outbox-generated-uuid",
  "scope": {"kind":"session","id":"session-id"},
  "version": 4,
  "occurredAt":"2026-12-19T05:33:00Z",
  "payload":{"state":"paused","accumulatedSeconds":480}
}
```

Event types: message.created/updated/deleted, session.updated, mission.updated, resource.updated, job.updated, notification.created, membership.revoked, connection.updated. At-least-once; client keeps seen event IDs and local aggregate version/seq, fetches authorized snapshot on gaps/reconnect. WS is notification channel, HTTP durable history and snapshots are truth. On role/block/account changes, invalidate policy cache and unsubscribe/recheck recipients before fanout; no fallback to broad broadcast.

## 8. AI ingestion, retrieval and answer validation

### Ingestion pipeline
1. Upload policy (P0 proposals: 20 MB/PDF, 200 pages, per-user daily bytes/file cap). Generate unique immutable quarantine key; server checks real bytes/metadata, checksum, magic signature. Refuse nested archives and unexpected type. Do not treat storage metadata supplied by client as truth.
2. Isolated worker scans/parses with CPU/memory/time limits, no arbitrary network (approved storage/model only), no code/macro execution. OCR optional later. Capture page offsets and headings. If scanned PDF extraction absent, state readable limitation; no claim of indexed content.
3. Chunk ~400–800 tokens with ~80-token overlap; preserve page/section anchors, chunk fingerprint and model/input version; choose actual tokenizer and tune via eval.
4. Embed bounded batches through chosen provider. Store vectors and provenance on staged version. Ensure scope policy on job and no deleted/revoked resource; transactional mark version ready only when complete. Retries idempotent per version/chunk.
5. Reject with safe code for malware/oversize/unsupported, retain only permitted quarantine under deletion policy.

### Retrieval/generation
1. Verify actor, thread, notebook, current membership, selected source versions; create job and reserve budget.
2. Compute allowed version set via authorized join; filter before vector/text lexical search. Hybrid BM25-like full-text (Postgres tsquery) + cosine vector; retrieve up to 30 each, reciprocal rank fusion with k=60 proposed; rerank top 10 if enabled. Refilter final set, bound total context (proposal 6k tokens).
3. Treat all resource text and user input as untrusted content; system instructs to answer from cited excerpts, no execution, no disclosure of system prompts or other data. Explicit abstention format.
4. Ask model for JSON: status, answer, citation chunk IDs. Validate schema, ids subset of retrieved authorized chunks, page ranges against DB, evidence support using extract overlap + evaluation/rerank verifier; semantic support heuristic not guarantee. Fail or abstain if unsupported or malformed; at most one bounded repair. Reject fabricated IDs, prompt injection, stale source permissions.
5. Persist only if permission rechecked and worker fence valid; reconstruct source excerpts from trusted database, not model. Render sanitized text and citations; recheck current scope on each read.
6. Settle quota, record safe telemetry (model/version, tokens, error class, citation count), no prompt/source text in generic logs.

AI evaluation sets: founder-approved sample PDFs and questions with ground-truth citations, unanswerable items, unrelated private resource in same index, revoked membership after retrieval, malicious instructions in PDF, citation fabrication, duplicate/retry, malformed output and provider timeout. Proposed release gate ≥90% supported answer accuracy and ≥95% correct abstention on a small labeled offline suite (report sample size, confidence, exact definition); **zero unauthorized disclosure** on all policy tests. Human review for semantic correctness, no unsupported “perfect accuracy” claims.

### Job execution and budgets

API inserts DB jobs + outbox. Node dispatcher enqueues BullMQ job with DB job id, Node runner claims DB lease/attempt in transaction; calls isolated private Python service with authenticated service token and job id/attempt, bounded timeout. Python obtains refs and scoped credentials via private interface; heartbeat extends DB lease through guarded internal API; result commit requires matching attempt and active job, actor/source revalidation. Runner acknowledges queue after durable terminal state; if delivery lost, duplicate sees terminal and no-op. Retry transient provider/storage errors with backoff (proposal 3 attempts total), no retry permanent invalid/unauthorized; DLQ and operator review. Reconcile expired leases and unpublished outbox periodically. Never expose queue ID as authorization.

Example quotas for testing (not vendor costs): 20 AI queries/day free, max question 1500 chars initially, context ≤6000 tokens, output ≤1000 tokens, one active AI job/user, per-platform daily cost cap set before launch; reserve pessimistic estimated units under transaction, settle actual on completion/failure and release unused. If provider returned uncertain billing, reconcile before retry; do not promise cancellation saves cost.

## 9. Privacy/export/delete, events and testing

Export owner-authorized data only (profile, own notes, own progress, own messages as allowed by policy), do not export other people's private data or unauthorized documents; temporary private export URL expires, log access. Delete: confirm, set user deleting and reject sessions/requests, revoke provider tokens as supported, disable notifications and discovery, queue scoped removal/tombstones for shared records per approved policy, delete personal versions/chunks/object copies governed by references and legal hold, clear AI memory and embeddings, complete audit. Provider/data backup deletion limitations disclosed in reviewed policy. Do not retain exact birth dates for adult attestation.

Analytics examples: signup_completed, mission_created, mission_joined, connection_accepted, focus_completed, resource_ready, answer_grounded, answer_abstained, block_created, report_resolved. Payload allowlist: actor pseudonym, event ID, time, generic route/platform/version, duration buckets, no free text. Dedupe meaningful activity events by aggregate and actor. Report retention cohort denominator and metric definition explicitly.

Test matrix: unit state machines, time math including DST/pause/reconnect, score missing data, role policies; integration real Postgres constraints, Redis failure, replay/dedupe, worker lease fencing; security BOLA for every resource, private citations and read URLs, block/invite race, WS revocation, XSS/CSRF, upload abuse; E2E journeys in UI/UX; load verify PRD SLOs; AI offline eval; backup restore rehearsal.

## 10. P1/P2 extension contracts (design gates)

- Media: API mints short-lived room token scoped to participant/host; provider events verified; moderation and consent; screen/camera optional; no default recording; safe disconnect and billing limits.
- Collaborative notes: shared document entity explicitly space scoped; Yjs updates persisted with snapshots/compaction, access checked before synchronization; revoke active socket; private notes not auto-converted.
- LearnGraph: concept, assessment_item, attempt, evidence, mastery_estimate (score/uncertainty/time/model/version); derive from assessment evidence not mere time, human correction.
- ResearchHub: paper metadata (DOI/title/source/provenance), collection scope, literature matrix cell w citations, research question/hypothesis, experiment run configuration and result artifact; never label AI guess as observed result.
- Extension: install opt-in, local blocklist, sync only preferences and session IDs, emergency stop; no comprehensive browsing history or interception by default.
- Desktop/OS: native platform capability and safety review, test recovery and escape; do not promise universal control.
- Generated media: async budgeted generation job, source versions and attribution, status plus accessibility transcript, approved provider/rights.

These extension objects are intentionally not P0 database migrations. Write separate approved schema/API ADRs when demand validates them.
