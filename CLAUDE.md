# SDI-12 node setup interface (WRC LoRaWAN pipeline)

Self-contained handoff. Written 2026-11-17 from a long working session. Companion material in this folder: `fixtures/` (real logs and payload vectors) and `reference/` (the working Things Stack payload formatter and its test).
NEVER put AppKeys, AT PINs, API keys or credentials in this repo, in profiles, in fixtures, or in exported deployment records.

## How to work with me (the user)
- Consult me on every recommendation or decision. Present options with a recommendation and wait; do not silently choose. This includes tooling (build tool, framework, test runner), schema shape, UX choices, and anything in "Deferred" below.
- I test hardware by hand (Dragino node over Bluetooth, real sensors). You cannot touch the node. When you need behavior you haven't seen, ask me to run specific AT commands and paste the console output.
- Keep a running list of things you could not verify, and tell me at the end of each task.

## Goal
A web app that automates and abstracts configuring a Dragino SDI-12-LB/LS LoRaWAN node (US915, The Things Stack Sandbox) with SDI-12 sensors for field deployment, replacing the manual AT-command process.
Pipeline: SDI-12 sensors -> Dragino SDI-12-LB -> LoRaWAN -> The Things Stack -> ThingsBoard.

## Users and platform (decided)
- Lab members only, in the field. Internet is present but spotty, so the app must work offline.
- Web app: Web Bluetooth (needs HTTPS or localhost), service worker for offline. Chrome/Edge on desktop and Android. iPhone/iPad matter but are NOT a priority now (no Web Bluetooth in iOS Safari; revisit later).
- Keep core logic in plain JavaScript modules independent of the UI, so a native wrapper could reuse them.

## Scope (decided)
MVP flows:
1. Commission: scan a sensor, identify it, assign an address, record its serial.
2. Configure: choose sensors, generate config, push to node, read every setting back.
3. Verify: force an uplink, read the node's stored payload, compare with the expected layout.
Also: the app emits the Things Stack payload formatter (user pastes it; no API push for now). Things Stack/ThingsBoard onboarding is done separately by the user and may be combined later.
- One profile (node settings + sensor list) is the single source of truth and generates: AT commands, expected payload layout, Things Stack formatter, test vectors.
- Ideally the app interrogates each connected sensor (identify, measure, count values, read ttt, test concurrent support) to decide how to configure it.
- Saved configs: save and restore a node's config.
- Reads: default to concurrent (aC! then aD0!). If a sensor does not support C!, fall back to aM! for that sensor, but ALL data must still go out in ONE uplink payload.
- "Done" = every setting reads back correctly, a forced uplink produces a stored record of the expected length, and decoded values look sensible. The network-side check (SF7, FPort 2, expected length in Things Stack Live data) stays manual.
- Deployment record per node: DevEUI, sensor serials and addresses, config version, date. Exported JSON/CSV. No keys or PINs.
- Command timeouts must be user-customizable.
- AT PIN: the node answers "Incorrect password" when the PIN is needed; the app must resend the PIN and retry. Never persist the PIN in shared files.

## Deferred (keep a note, do not build yet)
- Characterize each METER sensor type (C! support, ttt, value count, warm-up, current). Only Solyx 14 is verified. Hydros 21 byte-count question open. Solyx 14: start reply says 4 values but D0 returns 3; a fourth may live in D1 (untested). The padding slot stays for now.
- Sensors-per-12 V-rail and battery-life model (12 V rail 100 mA; 15 command slots; concurrent pattern uses 2 slots per sensor, so max 7 sensors).
- Range policy: SF7 (DR3) needs a good link; the fallback would be AT+DATAUP=1 plus a decoder that reassembles pieces.
- Firmware version gating and OTA.
- iOS/iPad support. Combining onboarding with this app.

## Bench findings
- ADR/DR/commands survive a reset.
- A command that dumps the full config works (confirm exact command and output format with me).
- AT+CMDEAR clears DATACONV as well as COMMAND/DATACUT.

## Verified working node config (3x METER Solyx 14, addresses 1-3)
```
AT+12VT=5000        AT+ALLDATAMOD=1     AT+TDC=1200000
AT+COMMAND1=1C!,0,2,0   AT+COMMAND2=2C!,0,2,0   AT+COMMAND3=3C!,2,2,0
AT+COMMAND4=1D0!,0,0,0  AT+COMMAND5=2D0!,0,0,0  AT+COMMAND6=3D0!,0,0,0
AT+DATACONV4=1,2+2,2+3,2+4,2   (and 5, 6)       # 4th number is padding: sensor returns 3
AT+DATAUP=0         AT+ADR=0   then   AT+DR=3
```
Payload (FPort 2, 27 bytes): BAT(2, top bit = interrupt flag, mask 0x7FFF) + VER(1) + 3 x [permittivity/100, temp/10 (signed), bulk EC, padding], each uint16 big-endian.
Formatter: `reference/ttn-formatter-solyx3.js` (Things Stack custom JavaScript formatter; the user's existing formatter plus sensor type 6 = Solyx 14, 3 values + padding; `SENSOR_CONFIG=[6,6,6,0,0,0]`). Test: `node reference/test-v2.js`.

## Rules the generator must encode (learned the hard way)
- Set AT+ADR=0 BEFORE AT+DR=3 (the node says DR takes effect only after ADR=0). At DR0 a payload over 11 bytes arrives in The Things Stack as an empty uplink (no f_port, no frm_payload, SF10) while the node's own stored record looks fine.
- Byte budget = 3 + sum of DATACONV widths; must be <= 242 at DR3.
- AT+ALLDATAMOD=1 is required for DATACONV to capture replies (the supervisor's doc said 0, which gave all-zero payloads). With ALLDATAMOD=1, the aC! start slots need sendD0=2 (var3) so their replies are not captured.
- Stale slots: leftover DATACONVx/DATACUTx from an older config add zero bytes (24 in our case). Always dump the current config, clear with AT+CMDEAR, write every slot you use, read everything back. Never write onto unknown state.
- DATACONV drops decimal points and pads missing numbers with 0, so decoder scales depend on the decimals the sensor prints. An all-zero sensor group means "no reading".
- AT+CFGDEV powers the sensor per command: a separate aC! then aD0! returns an empty reply. For manual tests use AT+CFGDEV=1C!,3,1 (start, wait, D0 in one command).
- AT+PLDTA=n counts storage slots (a 27-byte record uses 3 slots), so use n >= 10.
- Concurrent pattern for N sensors: slots 1..N = aC! with timeout 0 except the last = max ttt (+ margin); slots N+1..2N = aD0!; DATACONV on the D0 slots only. 15 slots total.
- Node timing: setting queries answer in ~0.2 s; anything that talks to a sensor takes 6-9 s. BLE shuts down after 60 s of inactivity (button press re-enables it).
- Console format: commands echo; sensor commands print `RETURN DATA:` then the reply then `OK`. See `fixtures/observed-node-behavior.md`.

## Architecture sketch (propose changes, do not assume)
Transport (Web Bluetooth GATT service FFE0 / characteristic FFE1 write+notify, chunked writes, line reassembly) -> AT client (queue, per-command timeouts, PIN resend, reply parsing) -> node model (read, diff, write, verify) -> sensor catalog + generator (config, formatter, test vectors) -> wizard UI.
Build a simulated node from the observed replies in `fixtures/` so everything can be developed and tested without hardware.
Existing assets (not in this folder, ask me): `dragino-ble-console.html` (single-file Web Bluetooth console with profile runner) and an Android BLE terminal (Kotlin/Compose) from an earlier phase.

## Suggested first steps (confirm with me before starting)
1. Read this file and the fixtures; tell me what is unclear.
2. Propose repo layout and tooling (decision for me).
3. Propose the profile and sensor-catalog schema (decision for me).
4. Build the generator (profile -> AT commands, byte budget, formatter, vectors) with tests against `fixtures/payload-vectors.json`.
5. Build the node simulator and AT client; then the wizard UI.
