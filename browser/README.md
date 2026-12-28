# Dev-only browser checks

These pages are development verification tools, not production UI. They are served by Vite from
the repo root and are not part of the production build.

## Pixel PBKDF2 calibration

One-time physical-device calibration picks the production PBKDF2 work factor (~250 ms target,
within `100,000..2,000,000` iterations).

```bash
npm run dev
adb reverse tcp:5173 tcp:5173
# Optional host collector for the JSON result:
node browser/calibration-collector.mjs
adb reverse tcp:5174 tcp:5174

# Open the page in the phone's browser:
adb shell am start -a android.intent.action.VIEW \
  -d "http://localhost:5173/browser/calibration.html?report=1"
```

Without `?report=1`, the result is shown on the page; with the collector running it is also saved
to `/tmp/pixel-calibration-result.json`. Use `http://localhost:5173` (through `adb reverse`), not a
LAN HTTP IP, because `localhost` is a secure context for Web Crypto. Run 3 times and record the
device model, Chrome version, chosen iteration count, and measured latency. Re-run if the key
wrapping code or target device/browser changes materially.

**Stop the calibration collector process after the run** (for example Ctrl-C), and remove the
temporary `/tmp/pixel-calibration-result.json` report if it is no longer needed. Do not commit
device-specific calibration reports or secrets; the raw JSON report stays outside the repo (for
example `/tmp`).

Selected production work factor for this deployment: **1,750,000 iterations** (target ~250 ms,
within `100,000..2,000,000`). Each password wrap stores its own exact KDF parameters; existing
wraps keep their original parameters across recalibration as long as their stored iteration
counts are within `100,000..2,000,000`. Device-specific calibration reports or secrets must not be
committed.

## Real-browser IndexedDB key-store self-test

Exercises the actual browser IndexedDB implementation (transaction chain, CryptoKey structured
clone/nonextractability, persistence across a real page reload, clear-on-sign-out, malformed-record
errors, storage separation). It runs twice: first stores keys, then navigates to a fresh document
to verify persisted keys and clears them.

```bash
npm run dev
# Host Brave via the browser subagent, or any manual browser:
#   http://localhost:5173/browser/key-store-selftest.html
```

The page automatically replaces itself with `?phase=verify` after phase 1. It finishes with
`document.title === "KEYSTORE_SELFTEST_PASS"` (or `KEYSTORE_SELFTEST_FAIL`) and exposes
`window.__keyStoreSelfTestResult` plus console output for evidence. **Run this check in a
disposable development browser profile** (or clear site data for the origin afterward), because it
exercises real IndexedDB key material and cleanup; do not reuse a primary personal profile. Re-run
the check if the key-store implementation or browser version changes materially.
