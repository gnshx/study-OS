# StudyOS — UI/UX Design Specification

**Version:** 0.1.0 | **Date:** 2026-12-19 | **Status:** Proposed screen and interaction contract

Source of scope: [01-PRD.md](01-PRD.md). API/state contract: [04-LLD.md](04-LLD.md). This is a design specification, not a Figma file or implemented mockup.

## 1. Experience strategy

The product is a calm academic workspace with social discovery available when needed, not a social feed with educational add-ons. On every screen, prioritize the next meaningful action. Use missions as the organizing layer; personal work is private unless deliberately shared. Web optimizes deep work and multi-pane layouts, Android optimizes quick actions and continuity. Avoid dark patterns, deceptive badges, excessive streaks, decorative metrics, forced photo uploads and visibility defaults.

- **Connect:** relevant people, explained match, mutual consent.
- **Focus:** open task and resources in two actions; leave or pause safely.
- **Learn:** AI is grounded in sources, citation and uncertainty are visible.
- **Continue:** current mission, next task and upcoming session sync across devices.
- **Trust:** private vs shared scope always legible; block/report accessible.

## 2. Information architecture

### Web shell (desktop ≥ 1024 px)

```text
┌─────────────────────────────────────────────────────────────────────┐
│ StudyOS                       Search       Notifications     Account │
├───────────┬─────────────────────────────────────────────────────────┤
│ Home      │ Page heading and single primary action                  │
│ Discover  │ Mission summary / resources / context                   │
│ Spaces    │ Main content (responsive grid, list, reader)             │
│ Missions  │                         Optional contextual side panel   │
│ Library   │                                                         │
│ Planner   │                                                         │
│ Buddy     │                                                         │
│ Settings  │                                                         │
└───────────┴─────────────────────────────────────────────────────────┘
```

Collapsible sidebar 224–248 px, content width fluid; max-width 1,280–1,440 px for dashboards. Focus workspace is distinct fullscreen-optional mode with exit always visible, no unrelated navigation or notification toasts. At 768–1023 px use collapsed navigation and sheet for the contextual panel; below 768 px use mobile layout.

### Mobile (P0 Android/PWA, iOS P1)

Five persistent tabs: **Home**, **Discover**, **Spaces**, **Missions**, **Me** (profile/settings). Library, Planner and StudyBuddy are accessible from Home/Missions with clear actions; dedicated screens, not buried preferences. Global focus/resume action from Home. Deep links from messages or reminders open the relevant authorized object. Use platform navigation conventions, safe area, native keyboard, 44–48 dp minimum targets. Back from focus prompts only if unsaved note; never traps user.

### Navigation map

```mermaid
flowchart TD
    L[Landing] --> A[Sign in and consent]
    A --> O[Profile and goal setup]
    O --> H[Home]
    H --> M[Missions]
    H --> D[Discover]
    H --> S[Spaces]
    H --> K[Library]
    H --> P[Planner]
    H --> B[StudyBuddy]
    D --> C[Connection requests]
    S --> G[Space detail and channels]
    G --> M
    M --> F[Focus workspace]
    M --> K
    K --> R[Resource reader and AI]
    F --> Q[Session recap]
    Q --> H
    H --> U[Account and privacy]
```

## 3. Identity and design system

Working name StudyOS; do not use an existing proprietary interface as reference for exact duplication. Build original brand. Product language is plain, encouraging and academic. Primary typography: system-ui or self-hosted, license-verified neutral sans-serif (e.g. Inter). Code/technical details use monospace. Icons: Lucide-style consistent stroke; text labels for ambiguous actions.

### Token proposals (test contrast across states)

| Token | Light | Dark | Use |
|---|---|---|---|
| bg | #F6F7FB | #10131A | App canvas |
| surface | #FFFFFF | #181C26 | Cards/panels |
| surface-alt | #EEF0F7 | #242937 | Secondary areas |
| text | #172033 | #F4F6FB | Primary text |
| muted | #525F76 | #B4BDD0 | Secondary text |
| border | #D7DCE8 | #373F50 | Borders and dividers |
| primary | #4F46E5 | #A5B4FC | Accent/action; pair with tested on-color |
| on-primary | #FFFFFF | #171934 | Button text |
| success | #087C63 | #5EEAD4 | Verified completion |
| warning | #9A5700 | #FBBF24 | Needs attention |
| danger | #BB263B | #FCA5A5 | Destructive actions/errors |

Spacing scale: 4, 8, 12, 16, 24, 32, 48 px. Radii 8 (small), 12 (card), 16 (modal), full badges only. Font styles: page title 28/36, section 20/28, body 16/24, supporting 14/20, compact metadata 12/16; scale dynamically on mobile. Use restrained motion under 200 ms and respect reduced-motion preference. Reduce decorative graphics inside work screens. No advertising visual placements.

### Component library

`Button` (primary/secondary/tertiary/destructive), `TextField`, `Select`, `Toggle`, `Tag`, `Tabs`, `Avatar` (initials fallback), `Dialog`, `Sheet`, `Toast`, `EmptyState`, `Skeleton`, `ErrorPanel`, `AccessDenied`, `ProfileCard`, `ConnectionRequest`, `SpaceCard`, `MissionCard`, `TaskRow`, `SessionTimer`, `MessageList`, `MessageComposer`, `ResourceRow`, `CitationChip`, `AIAnswer`, `ScopePill`, `ReportDialog`, `OfflineBanner`. Document props, keyboard behavior, a11y names, error/disabled/loading variations in a component story environment.

## 4. User journeys (P0)

### J1: First successful session (AUTH-01 → PROF-01 → MIS-01 → FOCUS-02)

1. Sign in, verify email, acknowledge adult-only policy and terms.
2. Select 1–3 current topics or goal; optional scheduling preferences. Allow skip of nonessential fields, no profile image.
3. Choose a suggested seeded mission or create a personal goal.
4. Home shows next study task and “Start focus session” (default 25 min).
5. Session asks for a goal; timer uses server duration, reader optionally opened.
6. End normally or early; choose completion outcome and optional private reflection.
7. Recap: completed activity, next task; no exaggerated performance claim.

Time-to-first-action target: < 3 minutes for common signup path, validate using usability tests rather than claiming.

### J2: Study partner (MATCH-01 → MATCH-02 → CHAT-01)

Discover → topic/goal filters → candidate with 1–3 reasons → Connect request with optional short academic message → pending and retract option → recipient accepts → shared DM → propose session/mission invite (recipient accepts). Decline is discreet; no repeated prompts. No exact location or full schedule shown; overlapping windows only by preference. No results: adjust filters, browse available groups or use solo mission.

### J3: Space collaboration (SPACE-01/02, CHAT-01, LIB-01)

Create space → choose visibility and rules → owner role → invite → join/approval according to rules → General and Resources channels → upload/share file explicitly to space → member reads or asks group Q&A (authorized sources only). Members cannot manage roles; owner transfer before leaving; private links open sign-in then server authorizes.

### J4: Resource-to-understanding (LIB-01/02, AI-01)

Upload local PDF → progress/security processing → ready or readable error → open PDF → highlight/select page or choose sources → ask → answer cites page excerpts → select citation to jump to source → save own note → continue session. If no evidence, explain and offer another source; don't imply browsing unsupported content.

### J5: Buddy guidance (AI-02, PLAN-01)

Open Buddy → see current scope and memory status → ask “What should I study?” → suggestion explains relevant deadline/completed task → propose task/session changes → preview and confirm → server applies authorized action with idempotency → recap. User can dismiss, edit or clear memory. No AI silently scheduling or contacting anyone.

### J6: Safety and privacy (SAFE-01/02, PROF-02)

From profile/message/space menu → block/report sheet → choose reason → optional context → submit → immediate confirmation and next step; block hides contact, cuts DM and excludes from discovery; in shared spaces hide blocked messages and explain shared-space behavior without revealing reporter. Admin view limited evidence, action reason and appeal. Provide help and human contact option.

### J7: Continuity (SYNC-01)

Open phone after using laptop → authorized current session/mission retrieved → show time from server → resume study without duplicate start. Offline shows banner and last-known snapshot; locally queued permitted writes display pending. On reconnect, server validates or rejects stale changes; no silent data loss.

## 5. Screen specifications

| ID / route | P0 screen | Content and primary action | Exceptional states / contract |
|---|---|---|---|
| W01 / | Landing | Clear proposition, learn together, CTA sign up | Public; no fake profiles, counts or testimonials |
| W02 /auth | Sign in/onboard | Email auth, verification, adult attestation, terms | Expired token retry; provider unavailable; unauthenticated route |
| W03 /onboarding | Profile setup | Goal/topics/languages; optional availability; visibility default private until opt-in | Save progress, validation, skip optional, screen reader labels |
| W04 /home | Dashboard | Continue mission, next task, upcoming session, recent authorized library, start focus | No data → create personal mission/join invite; distinguish live vs stale |
| W05 /discover | Discovery | Filter topic, intent, schedule; profiles with academic reasons, connect | No candidates, opt-out, pending/accepted, rate-limit message |
| W06 /connections | Connections | Incoming/sent/connected tabs; accept/decline/cancel; open chat | Blocked not discoverable, pending states safe |
| W07 /spaces | Spaces | My spaces + discoverable groups; create/join | Invite invalid/expired, access denied, empty |
| W08 /spaces/:id | Space detail | Purpose, members, channels, resources, missions; admin menu if allowed | Not member, removed, banned, owner transfer |
| W09 /spaces/:id/channels/:channelId | Discussion | Chronological chat, reply, send, edit/delete own, report | Loading history, pending/retry, redacted deleted message, reconnect |
| W10 /dm/:id | Direct chat | Accepted contact only; propose session link | Relationship changed → read-only generic explanation or deny; block/report |
| W11 /missions | Mission catalog | My missions, browse authorized space missions, create | Empty, filtered, completed/archived |
| W12 /missions/:id | Mission detail | Outcome, milestones, tasks, resources, members, next session, personal reflection | Access revoked; progress kept separate from other users; no duplicate completion |
| W13 /focus/:id | Focus workspace | Timer panel, session goal, reader/notes/AI, visible exit | Offline authoritative snapshot, stale commands errors, completed/expired |
| W14 /sessions/:id/recap | Session summary | Actual duration, reflection, outcome, next activity | Early end; reflection private default, failure retry |
| W15 /library | Resource library | Scope selector, filters, upload/link, processing status | File rejected, quota, permission, retry |
| W16 /resources/:id | Reader | PDF page/zoom/search, personal notes, share action | Unsupported, still processing, resource deleted; signed URL refresh |
| W17 /notebooks/:id | Knowledge Q&A | Source checklist, conversation, cited answer, stop/retry, rating | No ready source; abstain; inaccessible citation; quota/provider unavailable |
| W18 /buddy | Assistant | Suggested next step, context indicator, memory settings, proposed action preview | Consent off; limited mode; cancel action; explain failure |
| W19 /planner | Agenda | Week/day view, due tasks, upcoming sessions, timezone | Empty, conflict, DST handled, no hidden external writes |
| W20 /settings | Preferences | Profile/privacy, notifications, memory, account export/delete, theme | Reconfirm sensitive actions; accessible destructive dialogs |
| W21 /moderation | Internal review | Report queue, assignment, minimal evidence, status/action/reason | Staff authorization only; audit; restricted views and appeal |

Mobile equivalents: M01–M20 map to W02–W20 where meaningful; full admin moderation stays web-only. Mobile focus reader is one pane at a time with bottom tabs (Read / Notes / AI), persistent timer mini bar, no accidental background session reset.

P1 screens add video room, co-edit document, flashcard review, quiz, mastery graph, extension management, research paper collection/literature matrix, optional calendar link. P2 screens add generated media gallery, experiment notebook, native OS focus preferences and institutional admin. Each receives its own interaction spec before build.

## 6. FocusOS detailed layout

```text
┌ Back / Exit Focus ───────── Mission title ─── Timer   Pause/Finish ┐
│ Reader / Lecture                 │ Notes / AI / Tasks             │
│ ┌ PDF toolbar: page, zoom ──────┐ │ ┌ Personal note ──────────────┐│
│ │ source pages                   │ │ │ editable, autosave status   ││
│ │ citation jumps / text select   │ │ └─────────────────────────────┘│
│ └───────────────────────────────┘ │ Scope: selected resource(s)    │
│                                   │ AI answer + citation chips      │
├───────────────────────────────────┴─────────────────────────────────┤
│ Session goal · Connection state · Personal reflection (on finish)  │
└─────────────────────────────────────────────────────────────────────┘
```

Timer never derives completion from browser interval alone. Do not hide Exit. Solo can pause/resume; shared session inherits host timer changes, self-leave not end for others. Time display uses tabular numbers and reduced motion. End/leave confirmation only if consequence meaningful; early exit permitted. If offline, clearly label estimated countdown and disallow authoritative host actions until reconnected.

## 7. Privacy, accessibility and interaction states

**Permission cues:** scope pills “Only me” / “Space: Algorithms”; share dialog displays destination and membership effect; hide locked actions only when identity policy permits, otherwise display disabled with explanation. Never rely on CSS to hide sensitive content returned by server.

**Forms:** validation on blur and submit; keep user input; do not use placeholder as label; errors tied to fields and screen reader summary. Confirmation for deleting resource/account, owner transfer, sharing private document, applying AI suggestion. Undo only if server supports actual reversal. No accidental auto-submit.

**Latency:** skeleton for predictable loading, spinner on action, timeout with retry; offline cache is labeled; no false success. Chat optimistic display pending, then acknowledged server ID or retry/send failure. File upload progress and asynchronous state separate from actual ready status.

**Accessibility checklist:** semantic landmarks and headings; visible focus; keyboard order; escape closes appropriate dialog and returns focus; no keyboard trap; title/labels; color not sole signal; captions where available; minimum 4.5:1 text contrast for ordinary text and 3:1 for large text/UI boundaries where applicable; mobile text scaling; reduced motion; zoom at 200%; PDF reader with accessible extracted text when permitted. Test NVDA/VoiceOver/TalkBack plus keyboard.

**Empty states:** action-oriented: create mission/join group/upload source; no fabricated students/events. **Notifications:** opt-in as applicable, generic lock screen privacy, dismiss/mute, no urgency manipulation. **Destructive state:** permission-denied should avoid revealing existence of private object.

## 8. Product research and design validation

Test prototype with 6–10 adults. Ask without coaching: create a mission, join group from invitation, find partner, start/leave focus, upload private file, cite answer, distinguish personal vs shared data, block user. Record success, time, misclicks, errors and verbal feedback; consent first. Aim at ≥ 80% unassisted task completion before alpha, not a verified benchmark. Re-test changes. Capture design decisions in ADR/product log; update LLD if behavior changes.

## 9. Delivery handoff

- Component states implemented before feature route integration.
- Error/empty/offline/permission states have tests and visuals.
- Keep API contract stable across clients and centralized design tokens.
- Run mobile and desktop device checks, responsive widths, keyboard, text scaling, dark/light contrast.
- Use real licensed or founder-supplied assets; do not directly copy proprietary UI.
