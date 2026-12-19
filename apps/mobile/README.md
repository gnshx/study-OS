# StudyOS Mobile (`apps/mobile`)

The Expo / React Native Android companion app is intentionally deferred to **`EPIC-10` / `DEV-020`** to keep the local disk footprint and CI runtime lean during web and API alpha development.

## Planned integration

When `EPIC-10` begins, `apps/mobile` will:

- Consume `@studyos/contracts` for shared Zod schemas and typed API/WebSocket payloads.
- Consume `@studyos/design` for color, spacing, radius, typography, and motion tokens.
- Implement the five persistent tab destinations specified in `docs/02-UI-UX.md §2`: **Home**, **Discover**, **Spaces**, **Missions**, and **Me**.
- Stay aligned with the server-authoritative FocusOS session model, offline snapshot labeling, and 44–48 dp minimum touch targets.
