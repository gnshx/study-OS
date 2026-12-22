# StudyOS Mobile (Android Companion — Expo Router)

Status: **Contract-aligned with `/api/v1/*`** — all mobile screens, API envelopes, dual-mode authentication (`dev_fixture` + `oidc`), FocusOS action transitions (`POST /sessions/:id/actions`), and StudyBuddy (threads/citations, proposals, memory) match the backend controllers directly.

> **Workspace & Linking Note:** `apps/mobile` is intentionally excluded from `pnpm-workspace.yaml` and uses hoisted pnpm linking (`pnpm install --ignore-workspace` with `.npmrc` `node-linker=hoisted`) for Metro / Expo Router compatibility. Do not run `pnpm install` on disk-constrained local machines; run typecheck and Android bundle export on CI or the remote build host.

## Included Routes & Modules

- `app/_layout.tsx` — Root Stack layout with automatic light/dark theme tokens.
- `app/(tabs)/` — `Home` (`index.tsx`), `Discover` (`discover.tsx`), `Spaces` (`spaces.tsx`), `Missions` (`missions.tsx`), `Me` (`me.tsx`).
- `app/auth.tsx` — Dual-mode auth (`GET /auth/mode`): `dev_fixture` sign-in (`dev-token` + `bootstrap`) and `oidc` PKCE browser flow (`oidc/start` -> `studyos://auth/callback` -> `oidc/exchange`), plus 18+/terms gate and sign out (`POST /auth/logout`).
- `app/focus/[id].tsx` — Server-calibrated focus session controls using `POST /sessions/:id/actions` (`start`, `pause`, `resume`, `finish`) with `expectedVersion`.
- `app/library.tsx` — Resource library list (`GET /resources`).
- `app/buddy.tsx` — Interactive StudyBuddy: grounded notebook threads with `[n]` citation chips & truthful `Abstained` state, proposal generation/confirm/reject (`/buddy/suggestions`, `/buddy/proposals`), and consented memory review/delete (`/buddy/memory`).
- `app/settings.tsx` — Notification/quiet-hours & privacy pointers.
- `src/lib/api-client.ts` — `fetch` client with `expo-secure-store` token & CSRF storage, `Idempotency-Key`, and `401` session cleanup.
- `src/lib/endpoints.ts` — Typed helpers aligned with `/api/v1/*` (`{ data, ... }` envelopes and exact field names).

## Verification

```bash
cd apps/mobile
pnpm install --frozen-lockfile --ignore-workspace
pnpm typecheck
npx expo export --platform android --output-dir /tmp/studyos-android-export
```

For release builds, configure `EXPO_PUBLIC_API_URL`, your OIDC client ID, FCM push credentials, and `eas.json` for EAS Build.
