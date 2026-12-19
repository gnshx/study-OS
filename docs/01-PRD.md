# StudyOS — Product Requirements Document

**Version:** 0.1.0 | **Status:** Proposed design baseline | **Date:** 2026-12-19

See [README](README.md), [UI/UX](02-UI-UX.md), [HLD](03-HLD.md), [LLD](04-LLD.md), and [Roadmap](05-ENGINEERING-ROADMAP.md).

## 1. Executive summary

StudyOS is a learning environment for university students, independent learners and, over time, researchers. It combines social academic matching, persistent collaboration spaces, distraction-free study, resource-grounded AI, research workflows, planning and learning analytics. Its primary object is a **Learning Mission**: a specific goal with measurable milestones, trusted resources, learning sessions, people and progress.

**Positioning:** "Find your people. Build your knowledge. Stay focused."

**Problem hypotheses:** Academic work is fragmented across messaging, video, documents, calendars, AI and focus tools; finding reliable peers is difficult; group chat loses valuable academic knowledge; time spent does not necessarily imply understanding; useful AI answers often need grounding in course sources.

**Value proposition:** Move from a goal to the right people and resources, complete a meaningful study activity, remember what was learned, and know what to do next in one interface.

**Not:** A dating product, endless social feed, credential-granting institution, automatic homework submission service, surveillance tool, replacement device OS, or source of verified novel scientific findings.

## 2. Market and validation

| Category | Examples | Competitive insight |
|---|---|---|
| Virtual study communities | StudyStream / Study Together | Live rooms are established; rooms alone are insufficient differentiation. |
| Accountability matching | Focusmate; academic matching apps such as StudyPair | Matching alone is not a moat. |
| Source-based AI | NotebookLM/Gemini Notebook, StudyFetch | Notes, flashcards, audio/video and adaptive tutors are established. |
| Focus and productivity | Freedom, productivity workspaces | Blocking and timers alone do not prove learning. |

The differentiating hypothesis is that a mission unifies the peer network, shared resources, assessments and repeatable study sessions. No claim that individual features are unique. Working name is not cleared: see https://www.studyos.in/. Competitor sources to revisit before launch: https://www.studytogether.com/, https://www.focusmate.com/, https://notebook.google/, https://www.studyfetch.com/, https://freedom.to/.

**Phase 0 protocol:** Interview 20–30 adult learners from differing courses; ask for recent behaviors, not hypothetical purchase intent. Document workarounds, frequency, consequences, and tools used. Recruit 30 willing alpha testers; seed two course spaces and one placement mission with authorized resources and hosts. Validate the most common use case before expanding. Avoid using students' personal study data without permission.

## 3. Users and jobs-to-be-done

| Persona | Job | Starting use case |
|---|---|---|
| University learner (P0) | Finish a course topic with a reliable peer | Join a 25-minute exam revision session |
| Placement aspirant (P0) | Practice interview concepts consistently | Join a DSA mission; see upcoming tasks |
| Student group owner (P0) | Coordinate group learning and share resources | Create private course space; invite classmates |
| Independent learner (P1) | Stay accountable while studying a course | Find compatible members and build a library |
| Early researcher (P1) | Discover, synthesize and share evidence | Shared paper collection and review sessions |
| Research lead / institution (P2) | Manage collaborative projects and permissions | Track experiments and contributions |

P0 eligibility: adult users, self-attested at onboarding with abuse-report procedure; no school/minor-specific matching. University verification is optional and distinct from identity verification. No photos required, no gender/appearance ranking, no location tracking. Use broad institutional affiliation only if voluntarily provided.

## 4. Key product objects

- **User/profile:** Identity, goals, topics, declared skill level, learning style, languages, availability and visibility controls.
- **Connection:** Mutual accepted academic contact; pending, accepted, declined or cancelled; block supersedes every state.
- **Space:** Membership-controlled academic community; public discoverable, private invitation-only; public metadata does not imply unrestricted content access.
- **Channel:** Space discussion or resource channel; direct messages only between connected users.
- **Mission:** A personal or space-owned goal with milestones, tasks and learning activities; group membership does not automatically expose personal reflections.
- **Session:** Planned or instant timed activity, solo or shared, with a target, authoritative start/end and individual completion evidence.
- **Resource:** Private or explicitly space-shared file/link; explicit scope and version; contains extraction status and citations.
- **Knowledge notebook:** Collection of authorized resources used for a scoped AI conversation; P0 basic library + notebook.
- **StudyBuddy:** Permission-aware personal assistant; no hidden long-term memory or automatic disclosure.
- **Mastery:** Future evidence-based estimate tied to assessment results; do not present time or self-reported completion as mastery.

## 5. Core loop and success

1. Choose a learning goal.
2. Start or join a mission; solo is always available.
3. Discover relevant partners or invite peers.
4. Start a focus session using a curated resource.
5. Ask a cited question or record a note.
6. Mark task progress and reflect on learning.
7. Receive a relevant next action or reminder, opt in.
8. Return for another purposeful session.

Activation definition: first completed meaningful activity within seven days of signup (completed focus session with learner reflection, milestone task, or a completed assessment once supported). Avoid counting passive dwell or raw AI messages as learning.

North star: weekly unique learners completing at least one meaningful activity. Track activation, D7 retention (cohort of signed-up users returning and meaningful activity on day 7, exact definition documented), weekly study session completion, accepted connections leading to a shared session in 14 days, resource reuse, opt-out rate, abuse incidents, citation accuracy, cost per active learner.

Proposed exploratory beta goals: 100 users, 60% activation within 7 days, 30% D7 meaningful retention, 25% accepted connections leading to shared session within 14 days, 20+ structured interviews. These are hypotheses, not forecasts or researched benchmarks.

## 6. P0 functional requirements

Requirement IDs remain stable across designs and tests. P0 web alpha can launch before native Android; campus beta adds Android.

| ID | Capability | Required behavior / acceptance |
|---|---|---|
| AUTH-01 | Signup/login | Email sign-in via chosen managed auth provider; verified identity token and email; adult self-attestation, policy acceptance; cancel and retry sign-in; authenticated data never available to guests. |
| AUTH-02 | Session/account | Sign out, revoke sessions where provider supports it, request export/deletion; account disable denies requests immediately; removal workflow auditable. |
| PROF-01 | Academic profile | Edit name, optional avatar, self-declared level, topics, goals, availability/timezone, languages; controlled field visibility; no exact location. |
| PROF-02 | Privacy settings | Discoverable toggle and contacts controls; same public surface on web/mobile; private fields excluded at API layer. |
| MATCH-01 | Discover | Rank eligible profiles by shared academic goals/topics, availability and style; explain 1–3 factors; no appearance signals or sensitive inference; empty state suggests group or own mission. |
| MATCH-02 | Connect | Send, accept, decline, cancel, disconnect; duplicate requests idempotent; no DM until accepted; block revokes contact. |
| SPACE-01 | Create/join | Create title, purpose, visibility and rules; public join subject to moderation policy, private signed single-use/limited-use invite; owner has control and transfer/close options; no accidental private disclosure. |
| SPACE-02 | Roles | Owner/admin/mod/member authorization; only privileged roles moderate; last owner cannot leave without transfer or closure; lost membership immediately revokes access. |
| CHAT-01 | Channels | Send text in space discussion and DMs; paginated history; retry idempotently; message sequence preserved; edit/delete own where allowed; no recording or file forwarding by default. |
| CHAT-02 | Notifications | In-app unread counts; optional push on Android; previews generic by default; mute channel/space, quiet hours, per-category opt-in. |
| MIS-01 | Missions | Create personal/space mission with goal, milestones, tasks, due dates and resource/session references; invite via space membership; status and completion tracked; owner/admin edit shared template. |
| MIS-02 | Progress | Each participant has independent task progress and reflection privacy; show authorized aggregate or explicitly shared progress; completion requires defined tasks, not just timer. |
| FOCUS-01 | Workspace | Open PDF/authorized lecture link, notes, timer, tasks and AI panel; hide unrelated discovery/chat while focusing; restore layout; safe exit. No system-wide blocking in P0. |
| FOCUS-02 | Sessions | Create/schedule/join/cancel; solo or mission/space session; server start/end, pause policy, reconnect and late join; record individual reflection; default 25/50 minutes and editable duration. |
| LIB-01 | Resources | Upload PDF and link; show processing, failed, ready, delete; explicitly share to selected space; private metadata/text never visible to nonmembers. Validate file type, size, URL and security scan. |
| LIB-02 | Reader/notes | PDF page navigation, search if extraction available, personal note linked to resource/page; basic note text, not real-time collaboration in P0. |
| AI-01 | Cited Q&A | Select ready resources; retrieve authorized chunks; grounded answers with page/section citations; abstain when absent; verify citation ids and ownership before returning; ratings. |
| AI-02 | Buddy Lite | Suggest next step from authorized goals, deadlines, previous completed activities and selected sources; explicitly confirm any change/schedule/invite; opt-in memory and view/edit/delete controls. |
| PLAN-01 | Planning | Weekly task list and session agenda; timezone-aware due dates; reminders opt-in; show overdue without shaming. |
| SAFE-01 | Block/report | Block, report profile/message/space, choose reason and optional note; immediately hide interactions; moderator review queue, audit and status, no punitive automatic AI-only decisions. |
| SAFE-02 | Admin | Authorized platform moderation; reasoned action; restricted evidence access, audit, no broad access to all private data. Abuse triage and appeal channel. |
| SYNC-01 | Continuity | Web and mobile use same API; reconnect after offline; show stale state; refetch server state; do not duplicate writes. |
| OBS-01 | Product telemetry | Privacy-minimized event taxonomy for activation, session completion, retention and failures; no message body, PDF content or prompts in general analytics. |

### P0 exclusions

No live video, voice rooms, screen sharing, full OS or native app blocking, unlimited AI, quizzes/flashcards generator, external calendar/email syncing, public searchable PDFs, native iOS release, code execution, collaborative note concurrency, external paper crawling, research automation, billing or marketplace in P0. Link-only support uses user-provided educational links; use sanctioned embeds where appropriate, avoid unauthorized transcripts/downloads.

## 7. P1 and P2 functional roadmap

| ID | P1 growth | Acceptance intent |
|---|---|---|
| LIVE-01 | Voice/video study rooms via provider | Explicit mic/camera permissions, host moderation, reconnect, consent and captions where supported; no default recording. |
| DOC-01 | Collaborative notes | Concurrent edits converge; scoped access and version recovery; revoke during active session. |
| AI-03 | Studio | Generate cited notes, quizzes, flashcards and review plans; asynchronous status; human edits; false-citation regression suite. |
| GRAPH-01 | LearnGraph Lite | Concept graph from selected materials plus verified assessment results; uncertainty and provenance shown; learners correct estimates. |
| BLOCK-01 | Browser extension | Explicit user allow/block lists, pause/stop and emergency exit; no browsing history shipped unless specifically consented; maintain platform compliance. |
| RES-01 | ResearchHub entry | Paper records/DOI, authorized scholarly metadata, literature matrix, private annotations, partner discovery and reference exports; cite evidence and preserve version/provenance. |
| PLAN-02 | Calendar sync | Optional scoped OAuth, revocation; read-only first; confirm writes later. |
| MOBILE-02 | iOS companion | Device permissions, parity for core flows, accessibility and platform review. |

P2: audio/video summaries (licensed resources, cost-capped asynchronous jobs), native desktop/Tauri, optional OS-level controls where permitted with safe escape and tested device recovery, reproducible experiment tracking, advanced paper writing and bibliography, institutional tenancy, coaching marketplace, coding sandbox with strict isolation. Research AI must distinguish source claims, uncertainty, suggested hypotheses and measured results; no fabricated citations or lab results.

## 8. Trust, privacy and academic integrity

- Always deny by default; permissions checked at resource retrieval, file URL minting, real-time subscription and every AI tool call.
- Space membership cannot grant access to personal notebooks unless intentionally shared; revoking membership revokes future access; downloaded copies cannot be clawed back, disclose that.
- Report handling: queue, verify, reasoned warning/suspension/removal, appeal; restricted audit access; preserve necessary evidence according to approved policy.
- Adult launch only; promptly route suspected underage accounts to review. Do not require uploading government ID in P0.
- Never expose private email, birth date, precise location, contact number, private notes or private schedule in discovery.
- Explicit consent on AI memory, push alerts, optional recordings (later) and integrations. No hidden productivity scoring or punitive streaks.
- User-uploaded content: require right to upload/share; report/takedown process; links instead of copies when appropriate. No automated paywall circumvention.
- Tutor supports learning: tips, explanations and practice; not claim compliance with all academic rules; users follow course policies.
- Offer export/deletion requests, visible retention policy, access logs for sensitive moderation, incident response. Obtain jurisdiction-specific expert review before commercial/public launch.

## 9. Nonfunctional requirements (initial proposed targets)

| Category | Beta target / methodology |
|---|---|
| API responsiveness | P95 < 400 ms on non-AI authenticated reads/writes under agreed load test, excluding network/client overhead and uploads. |
| Web performance | P75 LCP ≤ 2.5 s on tested core-route device/network cohort; monitor field results. |
| Messaging | P95 server durable acceptance-to-delivery ≤ 1 s for connected members in single region under beta load. |
| AI | Acknowledge job/stream ≤ 2 s P95 where feasible; provider-dependent completion shown separately; enforce per-user quotas and budgets; allow cancel. |
| Accessibility | WCAG 2.2 AA target, verify keyboard, focus visibility, labels, contrast, reduced motion, screen reader on core flows. |
| Resilience | No duplicate writes on retry; recover session/message state from server; tested backup restore; proposed RPO 24h/RTO 4h for beta. |
| Security | Zero known critical/high unresolved authorization/security findings at release; secrets absent from clients and logs; cross-scope negative tests. |
| Reliability | Proposed 99.5% P0 monthly availability for core non-AI paths; monitor error budget, do not promise before evidence. |

## 10. Revenue and economics

Initial free beta; subscriptions only after retention and cost measurement. Hypotheses: Student Pro ₹149–299/month; Research Pro ₹499–999/month; institution custom; not validated prices. Free collaboration should remain useful. Quotas on expensive AI tokens, ingest and media; track unit costs per active and paying user. No advertising interrupting focus sessions or paid appearance ranking. Validate willingness to pay with consent and transparent terms.

## 11. Launch criteria

Product: 10 end-to-end journeys (signup, privacy, connect, private space, chat, mission, shared session, PDF, grounded Q&A, block/report) pass using distinct real accounts on web; Android core flow passes for beta. Engineering: migrations and rollback plan, restore drill, idempotency/reconnect tests, cross-scope AI/URL tests, SLO dashboard, no critical/high security issues. Operations: abuse inbox monitored, escalation owner, reporting/help, consent and published privacy/terms reviewed, costs capped, support and feedback loop. See [roadmap](05-ENGINEERING-ROADMAP.md).

## 12. Open decisions and risks

- Confirm public brand/domain/trademark and founder-approved product copy.
- Confirm initial distribution country, hosting/retention, provider contracts, accessibility audit and legal review.
- Social cold start: seed real cohorts and missions; allow solo mode; no fabricated activity.
- Too much scope: implement vertical slices only and defer non-P0 work.
- AI hallucinations and source poisoning: scoped retrieval, citations, evaluation, abstention and human oversight.
- Cost: hard per-user/platform budgets, queue limits, provider fallback policy, no expensive default video.
- Safety: trained moderation owner, strict reporting response, block enforcement.
- Feature/roadmap changes require rationale, document updates and tests.
