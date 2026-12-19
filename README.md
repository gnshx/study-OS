# StudyOS (Working Name)

Collaborative learning operating environment for adult (18+) university students, independent learners, and researchers.

> **Status:** Early active implementation (Solo-Founder Vertical Alpha order, P0 baseline). Public brand clearance pending (`studyos.in` is already in use).

## Specifications

All authoritative product, UX, architecture, and schema documents live in [`docs/`](docs/README.md):

- [`docs/README.md`](docs/README.md) — Overview & agent baseline rules
- [`docs/01-PRD.md`](docs/01-PRD.md) — Product requirements & acceptance criteria
- [`docs/02-UI-UX.md`](docs/02-UI-UX.md) — Information architecture, design tokens & screen specs
- [`docs/03-HLD.md`](docs/03-HLD.md) — High-level system architecture
- [`docs/04-LLD.md`](docs/04-LLD.md) — Schema, REST/WS contracts, matching & AI pipelines
- [`docs/05-ENGINEERING-ROADMAP.md`](docs/05-ENGINEERING-ROADMAP.md) — Phased backlog & release gates
- [`docs/adr/README.md`](docs/adr/README.md) — Architecture Decision Records (`ADR-001`–`ADR-012`)

## Repository Structure

```text
study-OS/
├── apps/
│   ├── web/              # Next.js App Router (TypeScript + Tailwind CSS)
│   ├── api/              # NestJS modular monolith + WebSocket gateway (/api/v1, /ws/v1)
│   ├── job-runner/       # Node BullMQ + PostgreSQL outbox dispatcher
│   └── mobile/           # Placeholder until DEV-020 (Expo Android companion)
├── services/
│   └── ai-worker/        # Isolated Python 3.12 (uv + FastAPI) ingestion & RAG worker
├── packages/
│   ├── config/           # Shared TS/ESLint configs & strict Zod env validator
│   ├── contracts/        # Zod schemas, error envelope, pagination & OpenAPI export
│   └── design/           # Light/dark CSS + JSON design tokens from 02-UI-UX.md
├── db/                   # SQL migrations (PostgreSQL + pgvector), runner & synthetic seeds
├── infra/                # docker-compose.yml (postgres+pgvector, redis, minio) & .env.example
├── tests/                # E2E, security, load & AI offline eval suites
└── docs/                 # Specifications & ADRs
```

## Local Setup (Updated in EPIC-00)

1. Copy `infra/.env.example` to `.env` (never commit `.env`).
2. Start local services: `docker compose -f infra/docker-compose.yml up -d`.
3. Install dependencies: `pnpm install`.
4. Run migrations & seed synthetic data: `pnpm db:migrate && pnpm db:seed`.
5. Run checks: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
6. Python AI worker tests: `cd services/ai-worker && uv run pytest`.

## Security Defaults

- Deny-by-default server authorization across REST, WebSocket, signed URLs, and AI RAG.
- Dev-only fixture authentication is strictly forbidden when `NODE_ENV` is `staging` or `production`.
- No secrets, private message bodies, raw prompts, or document text in logs or telemetry.
