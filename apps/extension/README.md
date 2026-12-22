# StudyOS FocusOS Browser Extension (Manifest V3)

A zero-build-step Chrome / Chromium Manifest V3 extension that provides opt-in distraction blocking during StudyOS focus blocks.

## Design Principles
- **Opt-in only**: Blocking rules are only active when you explicitly start Focus Mode.
- **No lock-in**: An always-visible **Emergency Exit** button in both the popup and blocked page immediately clears every `declarativeNetRequest` dynamic rule.
- **Local-first**: State, duration, and blocked domains live in `chrome.storage.local`. An optional StudyOS API origin field is reserved for future session sync.

## Load Unpacked (Chrome / Edge / Brave)
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `apps/extension`.
4. Pin **StudyOS FocusOS**, edit your blocked domains under **Options**, and start Focus Mode whenever you want distraction protection.

## Files
- `manifest.json` — Manifest V3 definition (`declarativeNetRequest`, `storage`, `alarms`)
- `background.js` — Service worker managing state, alarm auto-expiry, and dynamic redirect rules
- `popup.html` / `popup.js` — Focus Mode toggle, countdown timer, and Emergency Exit
- `options.html` / `options.js` — Blocked domain list editor, default duration, optional API origin
- `blocked.html` / `blocked.js` — Calm redirect interstitial with Emergency Exit
- `styles.css` — Shared dark/light accessible styling
