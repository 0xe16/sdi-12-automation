# Decisions

Decisions made by the user. Add new ones at the bottom with the date.

## 2026-11-17

### Repo and tooling
- Layout: `src/core` (no DOM, no Bluetooth), `src/platform` (Web Bluetooth), `src/sim` (simulated node), `src/ui` (wizard), `test/`, `tools/`, `docs/`. `fixtures/` and `reference/` are the user's files and stay unchanged.
- Plain JavaScript (ES modules), with types written as JSDoc comments and checked by `tsc --noEmit`.
- Vite for dev server and build. vite-plugin-pwa for the offline service worker (wired up with the UI in step 5).
- Vitest for tests. Biome for lint and format (code and JSON only; Markdown is not reformatted).
- GitHub Actions runs `npm run ci`: lint, typecheck, tests, the reference formatter test and the secret check.
- The Dragino manual PDF is not committed; `docs/node-commands.md` summarizes what we rely on, with manual section numbers.
- UI framework: decided at step 5.

### Hosting
- Run locally for now (`npm run dev` / `npm run preview` on localhost). No public deployment.
- Field use for now: a laptop running the app on localhost (Android phones cannot reach a laptop's localhost, and Chrome will not run the service worker over a self-signed certificate). Revisit public hosting once the app is usable.

### Payload formatter
- The generator writes the whole Things Stack formatter from the profile's payload layout (not just `SENSOR_CONFIG`), keeping FPort 3, 5 and 100 handling.
- ThingsBoard depends on the current field names (`BatV`, `status`, `SOLYX14_1_temperature_C`, ...). Keep them, including the rule that a single active sensor has no `TYPE_address_` prefix.
- A payload whose length does not match the expected layout returns an error, not decoded values.
- Emit conservative (ES5-style) JavaScript, because the Things Stack formatter engine version is not known.

### Node interaction
- Forced uplink for Verify: the user presses the node's button; the app then reads `AT+PLDTA`.
- AT PIN: sent as raw text with no `AT` prefix. Kept in memory for the session only, never saved. On `Incorrect password`, resend the PIN and retry the command once; if it still fails, stop and ask the user to re-enter the PIN.
- Connect order (2026-11-18): after BLE connects, the PIN is the first thing sent. No AT command (not even `AT+VER=?` for the firmware check) goes out before the PIN is accepted.
- The node asks for the PIN again after some time even while BLE stays connected; any command (including keep-alive) may hit this.
- Keep-alive is allowed: when idle, send `AT+TDC=?` about every 40 s (BLE shuts down after 60 s without traffic).
- The SDI-12 BLE console uses the same BLE handling as the uploaded `dragino-ble-console_v3.html` (chunked writes, line reassembly).

### Records
- Each config has a user-chosen name plus a date; the deployment record stores both.

### Schema (step 3)
- Four JSON kinds, each with a `schema` version: sensor catalog (ships with the app), profile (named config, single source of truth), node snapshot (raw settings, taken before every write; restore = write it back), deployment record (JSON + CSV, one CSV row per sensor). Slots, DATACONV, layout, byte budget, formatter and vectors are always derived, never stored. Full shapes in `docs/schema.md`.
- Sensor serials live in the deployment record only; a profile is a reusable template.
- PAYVER carries a per-profile layout number (1-255). The generated formatter checks it and returns an error on mismatch. The Things Stack formatter is set per end device. (ThingsBoard `status` will show this number instead of 1.)
- The catalog includes the unverified types from the reference formatter (Hydros 21, TEROS 12, TEROS 21), marked `unverified`; the app warns and Verify is stricter for them.
- Command timeouts are app settings stored per laptop, not part of the profile.
- Sensor interrogation results (ttt, value count, C! support) go into the deployment record and only produce warnings when they disagree with the catalog.
- Validation is hand-written (no JSON Schema library), with plain-language messages.
- Deployment record gets generic fields only for now: site, optional location (lat/lon), notes, and an optional free-text position per sensor.
