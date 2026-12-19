# StudyOS — Engineering and Startup Roadmap

**Version:** 0.1.0 | **Date:** 2026-12-19 | **Status:** Proposed delivery plan

Start with [README](README.md) and [PRD](01-PRD.md). Use [UI/UX](02-UI-UX.md) for user behavior, [HLD](03-HLD.md) for boundaries, [LLD](04-LLD.md) for implementation. Do not treat the full-year feature matrix as a commitment.

## 1. Build philosophy

One vertical slice at a time. Each slice includes migration, server authorization and business logic, typed API, web UI, tests, telemetry, error/empty states and documentation. Mobile reuses proven core APIs. Keep the product useful even if AI or social discovery is unavailable. No unreviewed external deployments or paid services; confirm budget and credentials first.

Indicative 12-week P0 plan assumes adequate founder/team time; at 1–2 hours/day solo, expect a substantially longer schedule or reduce concurrent work. Weeks are relative to kickoff, not fixed calendar dates. Ship gated milestones, not according to an arbitrary deadline.

## 2. Phases and go/no-go gates

| Phase | Time hypothesis | Deliverables | Go/no-go |
|---|---|---|---|
| 0: Validate | Weeks 1–2 | Interviews, prototype, founder decision, alpha cohort, docs | Evidence of repeat problem; ≥ 15 committed prospective testers, seed owners; reviewed P0 and branding plan |
| 1: Private web alpha | Weeks 3–8 | Accounts, missions, matching, spaces, chat, focus, library, grounded Q&A, basic Buddy, safety | E2E suite and policy tests; initial core flows usable, data and cost safeguards |
| 2: Campus beta | Weeks 9–12 | Android companion, onboarding fixes, real user study missions, telemetry, reliability | Real retention/qualitative evidence, restore/security checks, operational moderation owner |
| 3: Growth | Months 4–6 (after validation) | P1 media, collaborative notes, assessments, extension, research entry, iOS where viable | Retention and economics justify scope, measured feature demand, safety review |
| 4: Ecosystem | Months 7–12+ | LearnGraph maturation, desktop, advanced research, media generation, institutional tools | Verified learning value, viable cost, regulatory/provider review, no unresolved high-risk findings |

Phase 0 should ask what students actually did last week and why existing tools were insufficient. Do not fabricate waitlist/signups or promise academic outcomes.

## 3. Prioritized epic backlog

**Labels:** P0 required for campus beta; DEV dependencies before feature task. Estimates below are rough relative work units (S < 1–2 focused days, M ~2–5, L ~1–2 weeks, XL split), not commitments. Most tasks require code review and test cycles. EPIC-00 begins before EPIC-01. Safety work relevant to every slice, not just EPIC-09.

| Epic | Requirements | Deliverable | Dependency | Size |
|---|---|---|---|---|
| EPIC-00 | Foundation | Monorepo, Compose, CI, contracts, env schema, DB/Redis/storage, synthetic seeds, design system skeleton | Phase 0 decisions | M |
| EPIC-01 | AUTH-01/02, PROF-01/02 | Verified sign-in, adult consent, profile/preferences, session guards and account lifecycle stub completed before release | 00 | L |
| EPIC-02 | MIS-01/02, PLAN-01 | Personal mission with tasks, progress and planner, then extend to spaces after 04 | 01 | M/L |
| EPIC-03 | MATCH-01/02, SAFE-01 | Explainable discovery, mutual connect/disconnect, blocking and rate limits | 01 | L |
| EPIC-04 | SPACE-01/02 | Spaces, roles, invite redemption, joins, owner transfer, space missions | 01/02 | L |
| EPIC-05 | CHAT-01/02, SYNC-01 | Channels, DMs, durable seq/idempotency, real-time updates, unread + in-app notices | 03/04 | L |
| EPIC-06 | FOCUS-01/02 | Solo/shared focus session, authoritative timing, reconnect, recap, focus shell | 02/04/05 | L |
| EPIC-07 | LIB-01/02 | Scoped private upload/link, scan, bounded extraction, PDF reader, own notes, explicit sharing | 01/04/06 shell | L |
| EPIC-08 | AI-01/02 | Notebook, chunking/embedding retrieval, cited Q&A, quotas, Buddy proposals + memory controls | 02/07 | XL, split |
| EPIC-09 | SAFE-01/02, AUTH-02, OBS-01 | Reports/admin/appeals, account export/delete, audit, retention, privacy-minimized events, security review | All relevant slices | L |
| EPIC-10 | SYNC-01, CHAT-02 | Expo Android core screens, deep links, optional push, continuity and device testing | 01–09 API stability | XL, split |
| EPIC-11 | Release | E2E/load/eval, staging/prod runbooks, restore drill, docs, costs, moderated beta | 00–10 | L |

For a solo founder, use a smaller alpha: personal mission + focus + scoped PDF Q&A, then add invites/spaces, then matching and Android. This still preserves the overall product design while avoiding an empty social network before user value exists.

## 4. Week-by-week P0 target (adjust using evidence)

### Weeks 1–2: Product validation and foundation
- Interview 20–30 adults; document top tasks, existing workarounds and concerns with consent.
- Design prototype of welcome, discovery, mission, focus and reader; run 6–10 usability tests; revise UI.
- Confirm adult-only policy, public brand check, data residency, auth and AI provider evaluation, budget, host owner.
- Initialize EPIC-00; branch protection, sample env files without secrets, test DB container, CI. Local synthetic fixtures only.

Gate: founder signs off working scope, requirements and resource constraints; 15 prospective active testers; no cost/policy assumptions disguised as facts.

### Weeks 3–4: First meaningful personal journey
- Identity/profile, consent, privacy, account disable.
- Home dashboard, create mission, milestone/tasks, own progress and planner.
- Implement simple solo server-authoritative timer early (subset EPIC-06), recap and next step.
- Implement storage-policy scaffolding with temporary mock adapter, test permission.

Gate: two test users can sign up and independently complete private mission activity; cross-user read/write tests pass, basic responsive UI works.

### Weeks 5–6: Collaboration
- Space creation, visibility, invitation, membership/roles, shared missions.
- Matching eligibility/score, requests, accepted DM, block. No inflated match percentage.
- Text channels, history, WS event reconciliation, idempotent sends, in-app unread, host shared focus.
- Run race tests for invite and request, member removal and blocking.

Gate: three synthetic accounts create a private mission, invite one, chat, complete shared session; uninvited account denied HTTP/WS/resource metadata. Lost/replayed events re-sync from DB.

### Weeks 7–8: Knowledge + AI
- Secure private upload quarantine and parser; PDF viewer, page/notes, explicit sharing.
- Notebook source selection; versioned chunk ingestion and embedding; authorized retrieval + cited answer and abstain.
- Async job status, lease/dedupe, retries, budgets, cancellation; AI eval fixtures.
- Buddy Lite suggestions from goals and resources; memory toggle and explicit proposed-action confirmation.
- Complete reporting and moderation (EPIC-09 must begin earlier); backup baseline staging.

Gate: real authorized test PDF → cited response, unanswerable question abstains, other user's PDF cannot leak through retrieval or citation; stale/revoked membership and unsupported citations denied; cost caps enforce.

### Weeks 9–10: Android and usability
- Expo build for internal adult beta, shared generated typed client.
- Authentication, home, discovery, spaces/chat, missions, basic focus/library/Buddy, settings/block/report.
- Deep links, timezone, notifications opt-in, background/foreground, server time sync, offline banner, retry behavior.
- Test physical Android devices across size/text scaling, web/mobile parity, accessibility.

Gate: web user joins mission; Android user receives invite and participates, reconnect does not duplicate messages or timer starts, block works on both. PWA remains fallback. Verify relevant store policies and developer account requirements before external distribution.

### Weeks 11–12: Beta release and iteration
- Account export/deletion and moderation discipline; operational contact, privacy/terms and provider review.
- Run full regression, cross-scope security, load and backup restore.
- Invite limited real cohort with opt-in; seed useful missions and host scheduled sessions.
- Observe failures, interview weekly, tune onboarding, reliability and pairing; no premature monetization.

Gate: release checklist passed, known blockers disclosed; beta metrics collected with consent and privacy-safe telemetry. If not, stay private and fix.

## 5. Example deliverable breakdown for engineering agents

Assign one ticket at a time. Ticket IDs reference PRD IDs; acceptance tests written before or with implementation.

| Ticket | Implementation | Definition of done |
|---|---|---|
| DEV-001 | Workspace scaffold, contracts, Compose | Fresh clone local start documented; lint/typecheck/test commands pass; no secrets tracked |
| DEV-002 | User bootstrap + auth guard | Verified provider token checks; denied inactive/unverified; fixture integration tests |
| DEV-003 | Profile preferences + onboarding | Valid fields and discoverability opt-in; no private fields in public response; responsive states |
| DEV-004 | Personal missions/tasks | Transaction and ownership guards; progress idempotent; web create/complete |
| DEV-005 | Focus solo timing | State transitions and version conflict, serverTime, pause/resume/end, clock tests |
| DEV-006 | Space membership + invites | Atomic redeem limits, expiry, banned member denied, last-owner rule |
| DEV-007 | Space mission integration | Shared tasks + separate personal progress; access revoked promptly |
| DEV-008 | Candidate ranking | Eligible-filter first, missing data normalization, timezone overlap, explanations |
| DEV-009 | Connection actions + blocks | Pair uniqueness, intended recipient, rate limit, bilateral filtering |
| DEV-010 | Durable channel messages | Sequence allocation, retries/dedupe, history, body validation, redaction |
| DEV-011 | WS events and reads | Subscription guard, outbox, version gap fetch, revocation tests |
| DEV-012 | Shared focus | Host permission, participant join/leave, scheduled session, recap |
| DEV-013 | Private upload | Quarantine keys, content limits, scan/lifecycle, signed read URL guard |
| DEV-014 | Reader and notes | Page navigation/extraction fallback, own notes, scopes visible |
| DEV-015 | Notebook source policy | Membership/version-aware resource selection, no accidental cross-scope attach |
| DEV-016 | Ingestion worker | Fenced leases, idempotent chunking, parser isolation, model adapter |
| DEV-017 | Grounded Q&A | Filtered retrieval, citation validator, abstain, budget, fixture eval |
| DEV-018 | Buddy suggestion/confirm | Inspectable consented memory, proposal expiry/idempotency/permission tests |
| DEV-019 | Moderation and data controls | Block/report/audit/appeal, export/delete, privacy/minimal telemetry |
| DEV-020 | Android core client | Auth, deep links, core API, lifecycle/reconnect, report and device tests |
| DEV-021 | CI/release hardening | Security/load/e2e/restore; staging smoke and operational owner signoff |

Change requests: update PRD and affected screen/API/data contract; attach decision to ticket; ensure migrations/negative tests are part of change.

## 6. Quality gates and testing strategy

| Layer | Required checks | Gate |
|---|---|---|
| Unit | State machines, score, schedule/timezones, permission policy, validators, quota math | All tests pass; representative edge coverage |
| DB integration | Fresh migration, rollback strategy, constraints, transactions/races, deletion policy | No cross-scope access or duplicate writes |
| API/contract | Auth, request validation, status/error schema, cursor, idempotency and optimistic concurrency | Generated clients compatible with latest schema |
| E2E web | Journeys J1–J7 and ten release flows from PRD | Core scenarios pass from fresh accounts |
| E2E mobile | Sign in, connect, join, chat, mission, timer, resource, report/block, reconnect | Device tested; no secret/private preview leak |
| Real-time | Disconnect/reconnect, duplicate/out-of-order events, auth expiry, membership revocation | No unauthorized payload or state drift |
| AI eval | Source accuracy, abstain, poisoned PDF, revoked access, hallucinated citation, provider failure and quota | Proposed ≥90% supported accuracy, ≥95% abstain on labeled sample, zero unauthorized disclosure; report methods and sample size |
| Security | OWASP-style BOLA/CSRF/XSS/SSRF/upload tests, dependency/secret scan, staff roles | Zero known critical/high unresolved findings |
| Reliability | Queue replay and lease fence, Redis outage, provider unavailable, storage errors, backup restore | Correct fail-closed behavior and tested recovery |
| Performance | Beta load shape in HLD, non-AI P95 <400 ms, WS ≤1 s P95, LCP P75 ≤2.5 s measured | Document actual results, regressions and environment |
| Accessibility | Keyboard, screen readers, contrast, text scaling, reduced motion | Critical flows usable, issues recorded/fixed |

Avoid “100% test coverage” claims; prioritize risks. Test using synthetic or explicitly consented material; never include sensitive real documents in CI. Make fixture corpus versioned; hold out evaluation questions. Each bug gets regression test.

## 7. Release and operations checklist

- [ ] Founder approved current docs and exceptions.
- [ ] Managed auth, region, model, object store contracts and policies checked; public brand/name reviewed.
- [ ] Dev, staging and prod isolated; no shared secret, client private key, public bucket or unintended public API.
- [ ] DB migration dry run; backup/restore drill measured; rollback/feature flag plan.
- [ ] Privacy notice, terms, age eligibility, content rights/takedown, account deletion, report/appeal and response owner reviewed.
- [ ] Support contact and on-call incident procedure established.
- [ ] Cost alerts and hard budget quotas configured; no provider billing surprise.
- [ ] Rate limits and abuse controls tested.
- [ ] Synthetic load/e2e/AI eval pass and evidence stored; no invented success report.
- [ ] Staging smoke with permission boundaries; Android signed/internal distribution reviewed.
- [ ] Beta invitation and onboarding instructions ready; collect feedback with consent.
- [ ] Release owner signs explicit approval; no silent public deployment.

Incident playbook: detect → classify → limit blast radius (disable feature/account or revoke credentials) → preserve minimum required evidence → investigate scope → communicate via approved policy → fix and test → postmortem with corrective tasks. Do not log private content or overpromise recovery. Backup recovery runbook must specify owner, schedule, encryption and integrity checks.

## 8. Growth experiments and economics

Start closed beta at IIT Bhilai with a course group and a placement mission. Host real sessions, recruit volunteer leaders and invite peers; no fake online users. Avoid broad marketing until repeated meaningful activity demonstrated. Track activation within 7 days, D7 meaningful retention, connections leading to actual sessions, reported relevance, cost/active user and safety turnaround. Calculate retention from signup cohort, avoid double-counting activity by aggregate IDs; compare same cohorts and report sample size.

Suggested tests:
1. Mission-first onboarding vs partner-first (measure time to meaningful activity).
2. Seeded groups that already have scheduled session vs empty directory (activation/retention).
3. Guided first PDF task vs generic chatbot landing (cited answer/reflection completion).
4. Opt-in buddy reminder vs no reminder (return rate, opt-out, complaints).

No dark-pattern nudges or claim experiments prove improved grades without appropriate evidence. Pricing hypothesis after retention: free baseline; Student Pro ₹149–299; Research Pro ₹499–999; institutional custom. Survey willingness to pay and measure usage costs. No ads in focus. Avoid unexpected charges; obtain explicit budget and subscription approval before integrations.

## 9. P1/P2 investment gates

| Expansion | Trigger for design/implementation |
|---|---|
| Live media | Users repeatedly coordinate outside app for synchronous discussion; model provider cost, consent/moderation and bandwidth verified |
| Collaborative notes | Active groups share/edit same resources frequently; ACL/recovery design |
| Assessments / LearnGraph | Evidence of consistent self-testing demand; correctness evaluation and uncertainty UI |
| Extension | Evidence distraction is primary friction; validate supported browser permissions and escape path |
| ResearchHub | At least several research groups request structured paper/experiment features; evidence/copyright and contributor roles reviewed |
| iOS | Demand from beta users and store sign-off capacity |
| Desktop/native blocking | Sustained focus demand; platform permissions/device recovery validated |
| Audio/video studio | User demand and affordable per-generation budget; source rights, captions, provider checks |
| Institution tools | Interest from real institutions; tenant model, access, contracts and legal review |
| Mentorship | Validated demand, moderation/payments/refund/eligibility processes reviewed |

## 10. Working with coding agents

Use one branch per epic/slice. A standard task prompt:

```text
Read docs/README.md and the linked PRD, UI-UX, HLD, LLD and roadmap.
Implement DEV-<ID> only and list requirement IDs.
First show impacted files and migration/API design. Respect the chosen P0 scope.
Build actual server policy checks; never mock them in production.
Write unit, integration and negative authorization tests and run relevant checks.
Report commands/results, limitations and known risks honestly.
Do not deploy publicly, charge a provider, store credentials in git, fabricate
test results, add P1/P2 features, or mask failures. Stop at the gate for review.
```

Review agent: inspect data access and edge cases, independently run tests, look for unauthorized scope leakage, retry races, migration risk, fake AI responses and UI stale/error states. Fix blocking findings before merge. Maintain ADR and changelog with evidence; do not regenerate the entire codebase to change one feature.

## 11. Immediate next steps

1. Approve/adjust the documents and confirm available team time plus budget.
2. Complete brand check and real user interviews; choose smallest value-delivering alpha.
3. Create private repository and copy these six documents under docs/.
4. Produce clickable screen prototype and validate core journeys.
5. Start DEV-001 and proceed only after each gate.

This schedule and backlog are proposed; actual velocity, pricing, user retention and technical performance remain unvalidated.
