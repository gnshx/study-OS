# StudyOS Mobile (Android Companion — Expo Router Scaffold)

Status: **Scaffolded (EPIC-10 / DEV-020)** — source layout, API client, SecureStore token helper, deep links (`studyos://`), and all P0 companion routes are in place.

> **Why dependencies are not installed yet:** Local root disk space is currently ~3.3 GB free (97% used). Installing `expo` + `react-native` `node_modules` and Android build caches requires ~10+ GB free. To avoid filling the disk or breaking the monorepo, `apps/mobile` is intentionally excluded from `pnpm-workspace.yaml` for now.

## Included Routes & Modules

- `app/_layout.tsx` — Root Stack layout with automatic light/dark theme tokens.
- `app/(tabs)/` — `Home` (`index.tsx`), `Discover` (`discover.tsx`), `Spaces` (`spaces.tsx`), `Missions` (`missions.tsx`), `Me` (`me.tsx`).
- `app/auth.tsx` — OIDC sign-in placeholder + session reset.
- `app/focus/[id].tsx` — Server-calibrated focus session controls (`Pause`, `Resume`, `End`, `Exit Focus`).
- `app/library.tsx` — Resource library list.
- `app/buddy.tsx` — StudyBuddy companion placeholder.
- `app/settings.tsx` — Notification/quiet-hours & privacy pointers.
- `src/lib/api-client.ts` — `fetch` client with `expo-secure-store`, CSRF header, `Idempotency-Key`, and `401` token cleanup.
- `src/lib/endpoints.ts` — Typed helpers aligned with `/api/v1/*`.
- `src/components/OfflineBanner.tsx` — Neutral offline state banner.

## Next Steps (when disk >= 10 GB free)

```bash
cd apps/mobile
pnpm install
npx expo-doctor
pnpm typecheck
npx expo start --android
```

For release builds, configure `EXPO_PUBLIC_API_URL`, your OIDC client ID, FCM push credentials, and `eas.json` for EAS Build.
