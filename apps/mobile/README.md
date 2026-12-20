# StudyOS Mobile (`@studyos/mobile` — Android Companion Scaffold)

Expo Router TypeScript companion app scaffold implementing the `EPIC-10` / `DEV-020` screen layout, API client, SecureStore token storage, deep-link intent filters (`studyos://`), and push device registration hook.

> **Install status (disk constraint):** Dependencies are intentionally **not** installed locally because `/` had only `3.3 GiB` free when this scaffold was created. It is excluded from `pnpm-workspace.yaml` so root `pnpm` / `turbo` builds and tests stay green. This scaffold has **not** yet been typechecked, bundled, or run on an Android emulator/device.

## Screens
- `app/(tabs)/index.tsx` — Home (FocusOS launch, active missions, recent library, StudyBuddy link)
- `app/(tabs)/discover.tsx` — Study partner discovery with explainable match reasons
- `app/(tabs)/spaces.tsx` — Spaces listing and join
- `app/(tabs)/missions.tsx` — Missions listing and join
- `app/(tabs)/me.tsx` — Profile, settings link, and sign-out
- `app/auth.tsx` — Local dev session entry (production builds must wire managed OIDC Authorization Code + PKCE)
- `app/focus/[id].tsx` — FocusOS timer controls with always-visible Exit
- `app/library.tsx` — Resource library listing
- `app/buddy.tsx` — StudyBuddy companion shell
- `app/settings.tsx` — Push device registration (`POST /api/v1/notifications/devices`)

## Next Steps (once >= 10 GiB disk space is free)
1. Install dependencies inside `apps/mobile/`:
   ```bash
   cd apps/mobile && pnpm install
   ```
2. Run typecheck and launch on Android emulator:
   ```bash
   pnpm typecheck
   EXPO_PUBLIC_API_URL=http://10.0.2.2:4000/api/v1 npx expo start --android
   ```
3. Before beta distribution, replace the dev cookie screen in `app/auth.tsx` with managed OIDC PKCE (`expo-auth-session`), wire FCM/Expo push token retrieval, and add `apps/mobile` to `pnpm-workspace.yaml`.
