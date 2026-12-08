# Handoff: accessible SDI-12 node setup tool

You are picking up a working tool and turning it into a version that **other labs and non-technical people** can use, **without losing any functionality**. This file is the full context. Read it all before changing code.

This file merges two handoffs: the 2026-11-23 "accessible version" handoff (the base, and the one to follow where they differ) and the original 2026-11-17 handoff (kept where it adds rules, findings or scope the newer one does not cover).

## How to work with me (the user)

- **Consult me on every recommendation or decision.** Present options with a short recommendation and wait for my answer. Do not silently choose. This includes tooling, schema shape, UX choices, and anything under "Open decisions" or "Deferred".
- Keep things simple. When I've asked for a simpler approach before, the simpler one won (example: configs are saved as files only; a load-by-ID library was built and then removed).
- I test hardware by hand (Dragino node over Bluetooth, real sensors). You cannot touch the node. When you need behavior you haven't seen, ask me to run specific AT commands and paste the console output.
- Keep a running list of things you could not verify, and tell me at the end of each task.
- Never put AT PINs, AppKeys, API keys or DevEUI lists in code, test fixtures, logs, exported records or committed files.

## Goal

Today the tool is a single HTML page used by people in our lab (Water Resources Center) who know the hardware. It replaces the manual AT-command process for configuring a Dragino SDI-12 node with SDI-12 sensors for field deployment. The new version should:

1. be usable by **non-technical people** (field techs, students, staff in other labs) who don't know AT commands or SDI-12;
2. be usable by **other labs**, who may have different sensors, different payload formatters and possibly different LoRaWAN setups;
3. keep **every feature** of the current tool (see "Feature parity checklist"). Advanced features can be tucked away, but they must still exist.

Field conditions: internet in the field is present but spotty, so the tool must keep working offline once loaded. Chrome/Edge on desktop and Android.

**"Done" for one node** = every setting reads back correctly, a forced uplink (button press) produces a stored record (`AT+PLDTA`) of the expected length, and decoded values look sensible. The network-side check (SF7, FPort 2, expected length in The Things Stack Live data) stays manual.

## What the hardware is and does

- **Node:** Dragino SDI-12-LB (battery LoRaWAN node; SDI-12-LS is the solar version). US915 in our lab, firmware v1.3.2. Configured over Bluetooth LE with AT commands after you press its button for 1–3 s.
- **Sensors:** SDI-12 sensors on one shared wire. Wiring: sensor power to +12v_OUT, ground to the GND next to it, data to SDI-12_DATA. Every new sensor ships at SDI-12 address 0, so sensors must be wired and re-addressed **one at a time**.
- Our bench sensors: three METER Solyx 14 (serials SX14000000530, SX14000000367, SX14000000536).
- **Network path:** node → The Things Stack (Sandbox) → ThingsBoard. The Things Stack runs a JavaScript payload formatter per application or per device (ours: per device). Registering devices in The Things Stack/ThingsBoard is a separate tool and out of scope here.

Full node reference: `reference/sdi12-lb-node-reference.md`. Real console transcripts: `fixtures/observed-node-behavior.md`. Payload test vectors: `fixtures/payload-vectors.json`.

## What exists now (start here)

`code/` is the current tool. Four front ends share one core; the **guided page** (with v3 as its Advanced tab) is the main one:

| File | What it is |
|---|---|
| `code/src/core.js` | **All logic, no DOM.** Catalog of sensor models (empty at start: no built-in types since 2026-12-04; the bench-verified Solyx 14 is kept as `EXAMPLE_MODELS` for the PoC/lite pages and the tests), model learning, config generator, per-node formatter generation, exports (CSV, printable sheet), AT client, fake node simulator, sensor detection, re-addressing, node read/diff/push. Exported as CommonJS for tests. |
| `code/src/ble.js` | Web Bluetooth transport (Dragino BLE UART: service FFE0, characteristic FFE1; chunked writes; line splitting). |
| `code/src/formatter-master.js` | **Our lab's own Things Stack payload formatter**, unchanged. Per-node formatters are this file plus minimal edits. |
| `code/src/page-guided.html` + `ui-guided.js` | **Guided page (built 2026-11-23): the default view.** Plain-language steps; the v3 page is embedded as its **Advanced** tab (v3 styles scoped to `#advanced` by the build). Both share one connection, sensor list, settings and console through `window.__sdi12` (a bridge at the end of `ui-v3.js`). Built as `sdi12-node-setup.html` and as the Pages `index.html`. |
| `code/src/page-v3.html` + `ui-v3.js` | **v3: the most complete version. Use this as the feature reference.** One dense three-panel page (Sensors / Config / Console). |
| `code/src/page-lite.html` + `ui-lite.js` | Lite version (v3 minus the 2026-11-23 additions). |
| `code/src/page.html` + `ui.js` | Original stepwise proof of concept (more explanation, fewer features). |
| `code/build.js` | Inlines core + UI + formatter into single self-contained HTML files (`sdi12-node-setup.html` = guided with Advanced, plus `sdi12-node-setup-v3/-lite/-poc.html`), and builds the GitHub Pages site in `code/dist/`: the guided page as `index.html` plus `sw.js` (offline service worker). Built files are not committed. |
| `.github/workflows/pages.yml` | Core tests, build, publish `code/dist/` to GitHub Pages (https://0xe16.github.io/sdi-12-automation/). Runs on every push to `main` (a merged pull request publishes by itself, since 2026-12-04) and by hand (Actions tab > Run workflow). The repo is public, so Pages needs no paid plan. To try a change before it is public, use `node code/serve.js`. |
| `code/serve.js` | Builds, then serves `code/dist/` on localhost (no GitHub, no installs): the same page and offline service worker that Pages would publish. Tries ports 8080, 5173, 3000, 8000, 9000, 4321 in that order (Windows often reserves 8080 and refuses it with EACCES); `node serve.js <port>` forces one. The offline copy belongs to one address, so the fixed order keeps it on the same port each time. |
| `code/tests-core.js` | 72 Node tests for core.js (`node tests-core.js`). |
| `code/ui-test-guided.js` | 50 headless-Chrome tests of the guided page: the whole practice flow (also from a clean slate), Bluetooth via the pretend device (PIN-first, wrong PIN, link drop + Reconnect), check-only mode, shared state with Advanced, the auto-applied read-mode suggestion, a leftover slot caught by the test reading, phone width, labels and 44 px targets, the restyled Advanced tab's layout, and the logo and AA contrast. |
| `code/ui-test*.js` | Headless-Chrome tests with Playwright against the fake node (`NODE_PATH=<playwright install> node ui-test-v3.js`). Each check prints how long it took. If the page throws errors while loading, a suite prints them and stops at once (instead of every check timing out). Test-only hooks shorten waits without changing the app: `window.__testSettleMs` (Test reading's 15 s wait after the press) and `window.__testRetryMs` (the 3 s gap between reconnect tries). Full run about 5 min (guided about 2 min 20 s). |
| `code/ui-test-parity.js` | **Feature parity suite** (45 checks): one check per item in the checklist below, run against v3 (the Advanced tab), each from a fresh page. Bluetooth items use a pretend Web Bluetooth device that wraps the fake node, so the real `ble.js` code runs (name filter, 20-byte packets, chunk size and delay, link drops). **Must stay green through any restructuring.** `PARITY_TARGET=guided` runs all 45 against the Advanced tab inside the guided page. Formatter rules are covered by `tests-core.js`. |

**Run:** `node build.js`, then open `sdi12-node-setup.html` (guided, with Advanced) or `sdi12-node-setup-v3.html` in Chrome or Edge (or `node serve.js` to run the Pages version, offline mode included, on localhost without GitHub; it prints the address). On the guided page choose **Practise without hardware**; in v3/Advanced choose "Fake" to use the built-in simulated node (PIN 123456 if "PIN" is ticked; "sensor at 0" adds a new unaddressed sensor). Everything except real Bluetooth can be exercised without hardware.

**Tested on the real node:** Bluetooth connect (with retry), PIN-first unlock (fresh and already unlocked), automatic PIN resend, firmware read, config read, scan, push + read-back, re-addressing (full and quick mode, to 7 and back), reconnect without the Bluetooth list, the whole guided flow including the Test reading (press, automatic reconnect, new record found and decoded), Check a node with a saved setup file (an unplugged sensor reported), an M! (sequential) sensor in a pushed config, exports generated (final bench run 2026-12-02). **Not yet tested on the real node:** reset to 0 (re-addressing), Learn, the exported decoder pasted into The Things Stack.

## Feature parity checklist (all must survive)

Each item below has a check in `code/ui-test-parity.js` (named `[Section] item`), except the formatter rules (in `tests-core.js`) and what needs hardware (real phones/laptops, the ~24 s timing).

**Connection**
- Web Bluetooth (Chrome/Edge desktop + Android). Optional device-name prefix filter (remembered). The BLE name is the node's DevEUI.
- Built-in fake node (demo/training mode, no hardware).
- **Nothing is sent before the PIN.** Connect sends nothing if the PIN box is empty; Unlock sends the PIN line first (raw, no `AT` prefix), then `AT+VER=?`. "Incorrect Password" stops. An already-unlocked node answers the PIN with `AT_ERROR` (bench 2026-12-01; older notes said "Correct Password"): unlock carries on at once. If the node asks again later, the PIN is resent automatically and the command retried. The PIN is never saved and is shown as `(PIN)` in the log.
- Firmware below v1.3.0: warn only, never block.
- Adjustable timeouts, line ending, PIN line format, BLE chunk size/delay.
- A dropped Bluetooth link fails the command in flight and all later ones with "Not connected" (never treated as "no sensor").

**Sensors**
- **Address new sensor:** wire one new sensor → finds it at 0 → moves it to the next free address (or a chosen one), skipping addresses already in use on the bus → adds it to the table. About 24 s per sensor.
- **Scan bus:** identify each address, test C! (concurrent) then M! (sequential); results are shown first and only added with "Add to table". Replacing an existing table entry with a different serial asks first.
- **Re-address any found sensor** (known model or not) to 1–9, or reset to 0 (factory).
- **Learn:** an unknown sensor model is learned from one real reading: one field per number, divisor from printed decimals, byte size suggested, user names the fields. "Take another reading" flags changing decimals. Learned models are saved in the browser and inside every config file that uses them.
- **No built-in sensor types (decided 2026-12-04):** a new browser starts with none (a clean slate, so the tool suits any lab and the demo starts from nothing). Types are learned from a reading, made by hand, or brought in by a setup file, and the browser remembers learned types (`sdi12.models`). Add sensor by hand with no types says what to do. In the guided steps, naming the values once adds every waiting sensor of that type. Learned types have no padding slot (fine, decided 2026-12-04: every value still reaches ThingsBoard); tests start from a browser seeded with the Solyx 14 example (`code/test-seed.js`). Setup files saved before that name the old built-in `solyx14` without its layout; loading them brings the example layout back (`legacyModels`), so they keep working with the same commands and config ID (decided 2026-12-04). The guided naming step asks for each value "Could this reading ever go above 327.67?" (the 2-byte limit for its decimals); yes uses 4 bytes, no keeps 2, and the words "bytes" and "data" never appear (decided 2026-12-04, so every value reaches ThingsBoard whole). It is not asked when 2 bytes cannot hold the first reading (already 4). The Advanced model editor shows the largest value as "max …" next to the decoded value. **ThingsBoard names (decided 2026-12-04, option a):** a type named fresh takes its prefix from the sensor ID (the Solyx gives `SLYX14_…`, with no padding), while the old built-in gave `SOLYX14_…` with padding. To keep the same keys and layout, lab nodes start from a saved setup file that carries the Solyx type; no code change.
- **Model editor:** edit learned/hand-made models (a changed key saves a separate model; the Copy to edit button was removed 2026-12-04 at the user's request), create a model by hand without a sensor, add/remove fields and padding, delete.
- **Add sensor by hand** to the config table (no discovery needed). In the Advanced tab it is a small **Add sensor without scanning** button under the sensor list (kept, tucked away: decided 2026-12-07).
- **Import / save sensor models (decided 2026-12-07):** **Import models** takes a models file or any setup file and adds only its models (the sensor table is left alone); a model with the same key but different contents asks first. **Save models** writes every model in the browser to one file (`sdi12-sensor-models-<date>.json`, `kind: "sdi12-sensor-models"`). This is how a lab shares its sensor types while the app ships blank. In the Advanced tab the buttons are **Add sensor model** (was New model (by hand)), **Import sensor models** and **Save sensor models**, small, always visible under the Sensor models fold-out.
- **Force save** of models or config files that fail checks, after a warning listing the problems.
- **Quick mode:** scans identify only (no C!/M! test); address changes trust the sensor's reply instead of re-identifying; no read-back after push. The new address is still checked to be free unless a scan already found it empty.

**Config and push**
- Interval and 12 V warm-up. Generated AT commands, payload byte budget (max 242 at DR3), 15 command slots.
- When concurrent sensors need more than 15 slots, the config shows a suggestion (keep the slowest sensors on C!, switch the rest to M!) with an **Apply suggestion** button. Sensors already on M! are never moved to C!.
- Up to 9 sensors, at addresses 1–9 (the master formatter's `SENSOR_CONFIG` has 9 entries; the tool takes its address limit from the master). Slots are the other limit: a concurrent sensor uses 2 slots and a sequential one 1, so 7 all-concurrent, 9 all-sequential, or a mix such as 6 C! + 3 M! (15 slots). A payload over 55 bytes gets a warning (see Known issues).
- Read + diff against the node (finds leftover slots), Push + verify (read back all 51 settings), Verify only.
- Config ID: an 8-hex-character fingerprint (hash) of the generated AT commands. Same commands = same ID. Used to match a node to its paperwork. It is one-way; configs are saved as files.
- Save file / Load file (JSON: sensors, interval, warm-up, models used, node name, site, config ID).

**Exports (named after the node name the user types; DevEUI is a separate field)**
- CSV: one row per sensor, including formatter type numbers.
- Printable sheet (HTML → Print / Save as PDF): node info, sensors with an "Installed" tick column, payload byte layout, AT commands, formatter changes, and the **full node formatter as an appendix** on its own page.
- Node formatter `.js` ready to paste into the device's own Uplink formatter in The Things Stack.
- **Copy decoder (decided 2026-12-07, 1a + 2a):** a button copies the same node formatter text to the clipboard instead of downloading it: in Advanced (`copyDecoder`, next to the .js export; "Copy formatter" in standalone v3), on the guided Paperwork step (**Copy the decoder**, with a note on where to paste it), and on the printable sheet's appendix (on screen only, hidden when printed; a saved PDF cannot hold a working button). The .js download stays.
- No keys or PINs in any export.

**Payload formatter rules**
- The lab keeps its **own master formatter** (`formatter-master.js`), widened on 2026-11-23 from addresses 1–6 to 1–9 (only the `SENSOR_CONFIG` line and its comments changed; the decoding loop already followed the array length). Each node gets a copy with minimal edits: the `SENSOR_CONFIG` line; a new type (6, 7, …) written in the master's own style only for models the master does not already decode (exact field match reuses the master's type number); and the **battery fix** (`& 0x7FFF` so the interrupt bit is not counted as voltage). Every master line is kept in order (tested).
- Output field names: `PREFIX_address_field` when the node has more than one sensor, otherwise just `field`. These become ThingsBoard keys, so names must not drift.

**Console**
- Shows everything: every received line untrimmed (blank lines too, unsolicited LoRa debug lines), every command sent, every app message, connection events. No size limit. Only the PIN is masked.
- Command history; common-command buttons (version, who's on the bus, identify/read for a chosen address, last stored records, settings queries, clear slots and reset with confirmation); user-saved custom buttons.

**Browser storage keys:** `sdi12.models` (learned models), `sdi12.namePrefix`, `sdi12.quick`, `sdi12.customCmds`.

## Verified working node config (3x METER Solyx 14, addresses 1-3)

The generator's acceptance target for this sensor set.
```
AT+12VT=5000        AT+ALLDATAMOD=1     AT+TDC=1200000
AT+COMMAND1=1C!,0,2,0   AT+COMMAND2=2C!,0,2,0   AT+COMMAND3=3C!,2,2,0
AT+COMMAND4=1D0!,0,0,0  AT+COMMAND5=2D0!,0,0,0  AT+COMMAND6=3D0!,0,0,0
AT+DATACONV4=1,2+2,2+3,2+4,2   (and 5, 6)       # 4th number is padding: sensor returns 3
AT+DATAUP=0         AT+ADR=0   then   AT+DR=3
```
Payload (FPort 2, 27 bytes): BAT(2, top bit = interrupt flag, mask 0x7FFF) + VER(1) + 3 x [permittivity/100, temp/10 (signed), bulk EC, padding], each uint16 big-endian.

## Hard-won rules (the generator must keep these)

- Send `AT+ADR=0` **before** `AT+DR=3`. At the lowest data rate a payload over 11 bytes arrives in The Things Stack as an empty uplink (no f_port, no frm_payload, SF10) while the node's own log looks fine.
- Byte budget = 3 + sum of `DATACONV` widths; must be ≤ 242 at DR3.
- `AT+ALLDATAMOD=1` is required for `DATACONV` (a supervisor's doc said 0, which gave all-zero payloads). With it, C! start slots need `sendD0=2`.
- Clear all slots first (`AT+CMDEAR=1,15`), write every slot used, read everything back. Leftover `DATACONV`/`DATACUT` slots from old configs silently add zero bytes (24 bytes in one bench case). Never write onto unknown state.
- `DATACUT` takes priority over `DATACONV` for a slot, so `DATACUT` must be empty (`0,0,0`) on `DATACONV` slots.
- `DATACONV` drops decimal points and pads missing numbers with 0. Decoder divisors must match the sensor's printed decimals. An all-zero sensor group means "no reading".
- One `DATACONV` holds at most 5 numbers (sensors with more are not supported yet).
- Concurrent layout: all `aC!` starts first (wait 0 except the last, which carries the longest ttt plus a margin), then one read slot per sensor in address order (`aD0!` for concurrent, `aM!` for sequential), so payload order = address order. 15 slots total.
- `AT+CFGDEV` powers the sensor per command, so a separate `aC!` then `aD0!` returns no data: test with `AT+CFGDEV=1C!,3,1` (start, wait and read in one command). A sensor command takes about 12 V warm-up + wait + 1 s.
- `AT+PLDTA=n` counts storage slots, not records (a 27-byte record uses 3): use n ≥ 10.
- Slot names are 1–9 then A–F, uppercase only.
- An absent sensor address answers "OK" after ~6 s with no data (not a timeout). So a **timeout is never "no sensor"**: the node itself didn't answer (busy, hung, restarting). Scans, Check node and re-addressing report it as "no answer in time" and never add, drop or re-address on it; a garbled identify reply is reported too, never guessed at (bench 2026-12-02). Each identify takes ~6 s, each C! test ~10 s. Setting queries answer in ~0.2 s.
- `AT+CFGDEV=?!,0` is unreliable with several sensors on the wire (returns one address).
- Firmware v1.3.0+ is needed for `DATACONV` and `sendD0=2`.
- Console format: sensor commands echo, print `RETURN DATA:`, the reply, then `OK`. A blank line comes before most OKs. Unsolicited LoRa lines (`***** UpLinkCounter= n *****`, `TX/RX on freq`, `txDone`, `rxTimeout`, …) can arrive in the middle of any reply, including right after the button press that starts Bluetooth. The AT client drops them from replies (`isRadioNoise`) and the console still shows them. The fake node can print them (`radioNoiseEvery`).

## Known issues and unknowns

- **Bluetooth drops (bench 2026-12-01/02, see fixtures):** the link drops **at once when the node's button is pressed** while connected. An idle drop after ~45 s was seen on 2026-12-01, but on 2026-12-02 a connected link stayed up 9.5 min with no traffic; the manual's "no activity connection on BLE in 60 seconds" most likely means nobody connected within 60 s. The keep-alive (`AT+VER=?` after 20 s without node traffic) stays as a harmless safeguard. Some drops (two 2 s into a C! test) are unexplained; one may be a node restart (below).
- **Node restart (bench 2026-12-02):** the node stopped answering for ~30 s, then printed `Dragino OTA bootloader US915 v1.3` and the link closed. Cause unknown (a >3 s button press?). The battery read 3.60–3.62 V in the stored records the same day, so a flat battery is unlikely. Bluetooth is on again after a restart (manual 1.8), so Reconnect should work. No special message for it (decided 2026-12-02).
- Untested on hardware: negative-number encoding in `DATACONV` (formatter assumes two's complement), a real non-Solyx sensor through Learn. (Quick-mode address change and an M! sensor at address 7 in a pushed config worked on the real node, 2026-12-02: 19-byte record, sensor 7's values in the last group.)
- Whether Solyx 14 prints a fixed number of decimals at high permittivity (wet soil / water). If not, the divisor changes with conditions.
- The manual says plainly (2.9.6, re-read 2026-12-02) that each stored record keeps at most 55 bytes of sensor data. On v1.3.2 (not yet seen on the bench), the forced-uplink check can only confirm payloads up to 55 bytes (6 Solyx sensors); the generator warns above that.
- The node prints `Attention:Take effect after AT+ADR=0` after every `AT+DR=3`, even when `AT+ADR=0` was just sent (bench 2026-12-02). The app reports it in plain words as a "node note" with nothing to do (decided 2026-12-04); the console still shows the raw line.
- **Node busy (bench 2026-12-01):** while the node sends its own uplink a reply can be ~10 s late; each radio line restarts the AT client's wait. `AT_BUSY_ERROR` means the command was not run: the AT client sends it again every 3 s for up to ~30 s. Connecting right after a button press can fail once; Connect and Reconnect retry up to 3 times, 3 s apart. Only one Bluetooth session listens at a time (an old one fed every line twice).
- **Stored records (bench 2026-12-01):** `AT+PLDTA` prints dates without leading zeros and breaks its output about every 256 characters, even inside a hex byte; `parseStoredRecords` reads it as a token stream. For about 15 s after a button press the node is busy (PIN unanswered, `AT_BUSY_ERROR`, which now ends a command at once); the Test step waits 15 s before reconnecting and keeps polling while the node is busy. The fake node mimics all of this (`busyAfterPress`).
- The manual says SDI-12 debug commands uplink their reply on FPort 100. Over BLE they almost certainly don't each uplink: the uplink counter rose by 1 across ~40 `AT+CFGDEV` commands in 15 min (bench 2026-12-02); in the final run a full scan plus two re-addresses raised it by 0. To confirm, watch Live data during a scan.
- The manual says datalog needs `AT+SYNCMOD=1` and `AT+PNACKMD=1` (manual 2.9.2). Our node answers `PNACKMD=0` and `SYNCMOD=1,0` (bench 2026-12-02) and still stores a record for every uplink, so the Test step works without changing them.
- Settings outside the 51 read back today can change the payload: `AT+EXT` (adds up to 8 bytes after PAYVER), `AT+INTMOD` (interrupt uplinks), `AT+PAYVER`.
- Which JavaScript version The Things Stack's formatter engine supports.
- **Factory reset (bench, user 2026-12-08):** `AT+FDR` resets the node's settings to factory defaults and keeps the LoRaWAN keys. It restarts the node at once, like `ATZ` (`Dragino OTA bootloader US915 v1.3`, the link closes, the app logs a 3 s timeout for it); Reconnect works and the PIN is the same. After it: ALLDATAMOD=0, 12VT=1000, ADR=1, DR=0, TDC=1200000, but the **15 command slots and their DATACONVs were kept**. Not in the app's Command list yet. Stored records not checked.
- **DR stayed 0 after FDR: solved (bench 2026-12-08).** FDR also reset the US915 sub-band to `AT+CHE=0` (no fixed sub-band), so the node never re-joined (`AT+NJS=?` answered 0) and while unjoined `AT+DR=3` answers OK but DR reads back 0. `AT+CHE=2` ("Attention:Take effect after ATZ") then `ATZ` (restart, link closes, Reconnect works): joined within ~30 s (NJS=1) and DR read 3. Our network uses sub-band 2. The app does not read or set CHE or NJS yet (fix options A/B/C put to the user 2026-12-08).
- How long before the node asks for the PIN again: about **5 minutes from unlocking, whatever the traffic, and across reconnects** (bench 2026-12-01 and 2026-12-02; the automatic resend handles it). An already-unlocked node answers the PIN with `AT_ERROR`; unlock treats that as "already unlocked".
- Button press to stored record: **13 s** (three times, 2 Solyx, bench 2026-12-01), **8–12 s** (five times, 2 Solyx, 4–5 s warm-up, bench 2026-12-02); likely longer with more sensors or a longer warm-up. The press drops the Bluetooth link. Press to Test-step result: 19–21 s.
- Reconnecting without the Bluetooth list (`device.gatt.connect()` on the node chosen before) works on the real node (six times, bench 2026-12-02; one attempt failed and the automatic retry 3 s later worked). The banner's **Choose the node again** stays as the fallback.
- Web Bluetooth does not work on iPhone/iPad (Safari). Some Chrome setups may refuse Web Bluetooth from a `file://` page; serving over HTTPS or localhost avoids that. Chrome will not run a service worker over a self-signed certificate.
- Our master formatter's INDIVIDUAL mode (`DATAUP=1`) treats byte 4 as the address, but Dragino sends the segment index there. Not used today.

## Deferred (keep a note, do not build yet)

- Characterize each sensor type (C! support, ttt, value count, warm-up, current). Only Solyx 14 is verified. Hydros 21 byte-count question open. Solyx 14: start reply says 4 values but D0 returns 3; a fourth may live in D1 (untested). The padding slot stays for now.
- Sensors per 12 V rail and battery-life model (12 V rail 100 mA). With up to 9 sensors allowed, the rail current is not checked yet.
- More than 9 sensors would need letter addresses (SDI-12 allows A–Z, a–z): master formatter, re-addressing and node support all untested.
- Range policy: SF7 (DR3) needs a good link; the fallback would be `AT+DATAUP=1` plus a decoder that reassembles pieces.
- Firmware OTA.
- `AT+COMMANDx` 4th number (validation: 1 = printable, 3 = CRC, with up to 3 resends by the node). The generator uses 0 on C!/D0! slots; turning it on would guard deployed readings against garbled replies but changes the verified config. Deferred 2026-12-02: test after release.

## Guided flow (agreed design, 2026-11-23; built the same day)

A fourth page sharing `core.js`; the Pages site opens on it. Steps, each with one main button, Back, and a time estimate:
Start (set up / check an existing node / practice with the fake node / Advanced; an optional **saved setup file** field above the choices is used by whichever choice is pressed next, decided 2026-12-01) → 1 Connect (press the node button 1–3 s, pick the node by its ID, PIN from the label, firmware check) → 2 Check node (reads settings and scans sensor numbers 1–9 by default; **Also check number 0** scans 0 too, and a new sensor found there is pointed to Find sensor; default **Keep these sensors**, or Start fresh; with a saved setup file it lists in plain words how the file differs from the wire (missing, extra, other model, other serial) and offers **Use the sensors found instead**, **Add the extra sensors to the saved setup** (known types; unknown ones wait for their values to be named) or **Keep the opened setup**, decided 2026-12-01) → 3 Add sensors one at a time (wiring card, Find sensor, Learn for unknown models, named once per type, up to 9) → 4 Review (interval, warm-up, plain summary, data-size bar; the read-mode suggestion is applied automatically with Undo; technical details hidden; the over-55-bytes note is not shown here since 2026-12-02, only in Advanced and on the Test step) → 5 Send (summary of changes, push + verify, Send again on failure) → 6 Test reading (press the button, read the stored record, check length and value ranges; required, with Skip-with-warning) → 7 Paperwork (sheet, CSV, config file, node formatter, Set up another node).
- **Set up from a file, automatically (decided 2026-12-07, option 1A):** with a saved setup file chosen, the start page offers **Set up a node from this file, automatically**. The Connect step also asks for the node's name (the file's name prefilled). After Connect the normal steps run by themselves with no Continue clicks: Check node, Review, Send (sent and checked), Test reading (the person presses the node's button), then it stops on Paperwork (no automatic downloads, so Chrome doesn't ask about multiple files). A status box under the step list says what is happening. **Match rule (decided 2026-12-07):** every sensor in the file has the same type at the same number on the wire and no other sensor answers; serial numbers may differ, and the ones found replace the file's (for the paperwork). Any difference, unclear sensor number, setup problem, failed setting or bad test reading pauses the run on that step ("Automatic setup paused"), which then works as usual. Back also ends it.
- **Sensor rows lined up (2026-12-07):** at every width the read mode and "Move to" share one column, and the remove x and Set share another at the same width (52 px). Phones: four lines (model + x / serial / read mode, Move to + Set / ttt and values).
- **Console panel grouped (decided 2026-12-07, option A):** small headings as in the Config panel: **Common commands** (Command ▾ with **Sensor** beside it, then Send / **Edit first** (was Put in box) / Remove), **Type a command** (box, **Wait (s)**, Send, then a small **Add to the Command list** (was Save box as button)), and **Log** with small Clear · Copy beside the heading; the log fills the rest. The Sensor picker stays usable whatever command is picked (so it can be set first). Done in `ui-guided.js`, moving only v3's own elements.
- **Scrollbars (decided 2026-12-07, option A):** thin, purple on a light track (light purple in dark mode), on the whole guided page and its Advanced tab.
- Time hints (about 10 s, 1–2 minutes, 25 s, 30 s) describe a real node; in practice mode they say "on a real node …" (decided 2026-12-04).
- A Console drawer (closed by default) shows everything, as today. It is hidden on the Advanced tab, which has its own console panel (the bar would cover its controls).
- **How it is built:** the guided steps call `core.js` directly and share v3's connection and sensor list via `window.__sdi12` (`connect`, `client`, `profile`, `setProfile`, `refresh`, `applyConfig`, `saveModels`, `setBusy`, `onLog`, `onDisconnect`). Paperwork buttons click v3's own export buttons, so the files are identical. Returning from Advanced redraws the current step without re-running it (no rescan).
- **Practice mode** uses the fake node; its `pressButton()` builds the stored record from the node's own slots (`uplinkPayload()`: DATACONV packing, two's complement for negatives), so a leftover slot shows up as a too-long test reading, as on the bench. The fake node also answers `AT+PLDTA=n,0`; `parseStoredRecords()` reads that output (bare slot lines, wrapped tails).
- **Test reading** reads the last stored record before the press, then polls `AT+PLDTA=10,0` every 4 s for up to 60 s for a new one, compares its length with the expected bytes, decodes it with the node formatter, and flags all-zero sensors. The Things Stack checklist (FPort 2, bytes, SF7) was taken off the step on 2026-12-02 (user request); that check stays manual, outside the app. There are no value ranges in the catalog, so the user judges whether values look sensible.
- **Keep-alive:** `AT+VER=?` after 20 s with no node traffic (app messages don't count), Bluetooth only (decided by the actual connection, not by the start choice: fixed 2026-12-02), never while busy.
- **Bluetooth layer (2026-12-01):** writes are queued (never overlap) and a write the node doesn't acknowledge within 5 s drops the link. `reconnect()` reconnects to the node chosen before without the Bluetooth list (bridge `B.reconnect()`, `B.canReconnect`).
- **Link banner:** link problems show in a banner under the tabs, on both tabs, with **Reconnect** (no list) and **Choose the node again** (list). After a reconnect the interrupted action carries on: Check node runs again, Send looks at the node again, Find sensor checks where the sensor ended up, Test reading checks for the new record.
- **Test reading (redesigned 2026-12-01):** entering the step notes the last stored record **before** the press, by itself (no Get ready click, decided 2026-12-01; the baseline is what tells the new record from older ones), then the user presses the node's button; the drop that causes is expected, the app reconnects by itself (no list) and looks for the new record. If that fails, the banner takes over and the check runs after Reconnect.
- **Back** goes to the previous step and shows what it had (Check node keeps its results; **Check again** rescans). **Check a node** goes check → Review → Send (verify only), and keeping the found sensors also keeps the node's own interval and warm-up.
- **Already connected** (e.g. in Advanced): the start choices skip Connect; the Connect step offers **Continue with connected node**. A Check node step that never finished runs again when you come back to it, and a check that stops with an error offers **Check again**. A successful connection clears a leftover link banner.
- **Console:** on screens ≥ 1000 px a side panel to the right of the steps (a slim tab when closed); on phones the bottom drawer.
- **Quick mode** in Advanced has an **i** button with a short explanation (hover, focus or tap).
- Errors: what happened, likely reason, what to do; raw lines behind Details.
- Layout: a single column that works on phone and laptop (separate phone/laptop versions may come later).
- Do not mention LED colours in instructions: the blue light only blinks while the node is joining a LoRaWAN network. On a 1–3 s press the light is only on while the button is held, so the Connect step just says "press the button for 1–3 s, then pick your node".
- **Advanced tab (decided 2026-11-23; restyled 2026-11-24).** Its purpose: one page you open and can do everything from, with all tools visible together, no hunting through sub-pages. When it is restyled in the guided look (larger targets, AA contrast, phone-friendly), keep it a single page with every tool on it; do not split it into separate sections behind a side menu. Restyle only with the parity tests in place.
- **The restyle (built 2026-11-24)** is styles only: `code/src/advanced.css`, loaded after v3's scoped styles in the guided page, plus jump links (Connection, Sensors, Sensor models, Config & send, Files and paperwork, Console) that only scroll the page; the models link also opens its fold-out. v3's markup, IDs and behaviour are unchanged, and the standalone `sdi12-node-setup-v3.html` keeps its old look as the reference. Guided (ECU purple) colours, dark mode too, 44 px controls, plain headings, red-outlined danger buttons. **Sensor rows, option B:** two lines (model, serial, read mode / ttt and values, re-address, remove); the re-address controls wrap rather than overlap on narrow panels. **Sensor models (decided 2026-12-04):** each model is a block, not a squeezed table row: the name and how it was made on line 1 (full width), the key with Edit / Delete on the right, then the fields and DATACONV in small text. **Config panel grouped (decided 2026-12-05, option B):** small headings in the order you use it (Settings: interval and warm-up side by side; Node: name, DevEUI, site; Result: the summary, AT commands, a Sample uplink fold-out and the formatter fold-out; Files and paperwork: **Load setup file** and one **Export ▾** menu (decided 2026-12-07, option A: Setup file, Spreadsheet (CSV), Printable sheet, Decoder (.js), Copy decoder; a menu button whose items press v3's own buttons, kept hidden; arrow keys, Home/End, Escape; the parity suite goes through it with `PARITY_TARGET=guided`); the buttons were named **Save setup file**, **Load setup file**, Export CSV, Printable sheet, **Things Stack decoder (.js)**, **Copy decoder**; renamed 2026-12-05 from Save file / Load file / Node formatter .js; "setup file" rather than "config" so the guided steps and Advanced use one name and it isn't confused with the config ID), labels lined up, and **Sensor models moved to the bottom of the Sensors panel**. Done by `arrangeConfig()` in `ui-guided.js`, which only moves v3's own elements (IDs and behaviour unchanged); the jump link "Exports" became "Files and paperwork". **Common commands** are one dropdown (Command ▾ + Send / Put in box / Remove for saved commands, decided 2026-11-30); it drives v3's own buttons, which stay hidden, so confirmations, the address picker, history and saved commands behave as in v3, and the parity suite goes through the dropdown with `PARITY_TARGET=guided`. **Fits the screen from 1200 px wide (decided 2026-11-30, options A + B combined; replaces the earlier "three panels above 1400 px"):** the page never scrolls; the three panels fill the height under the header and each scrolls inside itself only when needed. Tighter spacing, the console log fills its panel, the AT command list has a 150 px box, the jump links are hidden (everything is on screen), controls stay 44 px, and sensor rows use two lines since 2026-12-02 (see More room below). **On short screens (≥ 1200 px wide and < 900 px tall) the Advanced controls are 36 px** (decided 2026-11-30, an exception to the 44 px target, Advanced tab only), with tighter row spacing and a 90 px AT command box. Measured with 3 sensors after the 2026-12-02 changes below: neither 1920×1080 nor 1280×800 needs panel scrolling (more sensors scroll inside their panel). **More room (decided 2026-12-02, A–D, ≥ 1200 px):** A. on the Advanced tab the header is one slim row (34 px logo, name, the two tabs as pill buttons, connection pill), the guided tab keeps the full header; B. the connection bar is one line from about 1210 px (tighter spacing, shorter PIN box, the status text shortened with "…" and its full text as a tooltip; open Timing settings take their own line under the bar), wrapping below that; C. Read + diff / Push + verify / Verify / all rows are pinned to the bottom edge of the Config panel; D. sensor rows are two lines (number, model, read mode, remove / serial, ttt over values in small text, "Move to" + Set). At 1280×800 the panels went from 528 to 654 px tall. Below 1200 px: one column that scrolls, with the jump links. `ui-test-guided.js` checks 44 px controls, no overlaps or sideways scroll at 1440, 1200, 1280 and 390 px, that the page is exactly one screen at 1280×800 and 1920×1080, and the jump links; the parity suite passes against it (`PARITY_TARGET=guided`).

## Open decisions (ask me before building on these)

1. ~~Who the new users are~~ **Decided 2026-11-23:** a field tech or student who has never seen AT commands. A guided step-by-step flow in plain language is the default; an Advanced tab keeps every v3 tool one click away. See "Guided flow (agreed design)" below.
2. ~~How it's delivered~~ **Decided 2026-11-23; hosting decided 2026-12-02: the repo is public (no licence), and GitHub Pages publishes on every push to `main`** (automatic since 2026-12-04; the published site is public either way). GitHub Pages: one page (`index.html`, the v3 single-file build) plus a small `sw.js` so it works offline after one online visit. The cached copy loads at once; a new version downloads in the background and shows on the next open. The single-file HTML still works from `file://`.
3. ~~iPhone/iPad support~~ **Deferred 2026-12-02:** not for this release. Chrome/Edge on desktop and Android only. iPhone/iPad would need a native wrapper or a different transport.
4. ~~Other labs' setups~~ **Deferred 2026-12-02:** not for this release. Other regions (EU868 etc.), other network servers (ChirpStack, TTN Cloud) and a lab's own master formatter/catalog (e.g. a "lab pack" file) are left for later. Today other labs can learn their own sensor models, which travel inside setup files. **2026-12-07:** the app stays blank (no sensor types, our master formatter unchanged); labs share sensor types with Save models / Import models. A lab's own master formatter is still deferred.
5. ~~Sharing sensor models between labs~~ **Deferred 2026-12-02:** not for this release. For now models are shared inside setup files (Load file brings them in).
6. ~~Accessibility target~~ **Decided 2026-11-23:** WCAG 2.2 AA basics: full keyboard use, labelled controls, progress announced to screen readers, AA colour contrast, 44 px touch targets. Exception (2026-11-30): 36 px controls in the Advanced tab on short wide screens (see the restyle notes).
7. ~~Language and terms~~ **Decided 2026-11-23:** English only. Plain words in the guided flow (address → sensor number, C!/M! → read together / one at a time, DevEUI → node ID, uplink → test reading, formatter → decoder); technical terms stay in Advanced.
8. ~~Branding~~ **Decided 2026-11-23, applied 2026-11-24 (option A):** ECU Water Resources Center. **Logo changed 2026-12-04 (user request):** the reversed (white) logo (`code/src/wrc-logo.png`, 836×120, 21 KB, white with transparency, embedded by the build) on an ECU purple `#512178` header; its "Water Resources Center" letters are cut out, so the header must stay exactly that purple. Gold line on top, the purple continues into the tab bar, white header text and pill tabs (Advanced slim header), white focus outlines in the header. Purple `#512178` for buttons, links, step markers and focus outlines; gold `#FCC512` only as an accent (top line, current-step underline), never for text (gold on white is unreadable). The header stays purple in dark mode too; dark mode uses a light purple accent elsewhere. `ui-test-guided.js` checks the logo loads with its alt text and that header, tabs, buttons and text meet 4.5:1 in light and dark mode (measured ≥ 7:1). The user confirmed on 2026-12-04 that this use of the logo is fine. **Going public (decided 2026-12-02):** the logo stays in, and the repo has no licence for now (all rights reserved by default).
9. ~~Code structure~~ **Deferred 2026-12-02:** keep the single-file build for this release. A move to modules/bundler/test runner (an earlier session approved Vite + Vitest + Biome + JSDoc for a from-scratch project) can be revisited later. Keep `core.js` free of DOM either way.
10. ~~Bluetooth keep-alive~~ **Decided 2026-11-23:** yes: send a harmless query (`AT+VER=?`) about every 40 s while the app is waiting (e.g. while a sensor is being wired), plus a plain-language Reconnect message when the link drops anyway.

## Suggested first steps

1. Run `node build.js` and the tests; open v3 with the fake node and go through every feature in the checklist.
2. Propose (don't build yet) an information architecture for the accessible version: the guided flow (connect → add sensors one at a time → review config → push → export record), what stays in Advanced, and how errors are explained in plain language.
3. Ask me the open decisions that the proposal depends on.
4. Turn the feature parity checklist into automated tests against the fake node before restructuring, so nothing is lost.

## Files in this repo

- `CLAUDE.md`: this file.
- `code/`: current source, build script, tests and built HTML files.
- `reference/sdi12-lb-node-reference.md`: node and AT command reference (from the Dragino manual).
- `reference/sdi12-node-setup-v3.md`: what v3 added and why.
- `fixtures/observed-node-behavior.md`: real console transcripts from the bench.
- `fixtures/payload-vectors.json`: payload test vectors.
- `docs/bench-checklist.md`: the final bench session (2026-12-02): steps, what to expect, a results section.
- `docs/video-script.md`: the demo video script (about 9 min: guided, Advanced, optional real-node clip), word for word, checked against a run of the practice flow.
- `docs/recording-checklist.md`: recording day setup, order of takes, what to keep out of shot, editing steps.
- `docs/video-shot-list.md`: the earlier shot list, replaced by the script.
- `docs/knowledge-transfer.md`: what this project learned, written for the earlier Modbus project (Dragino node behaviour, app pattern, testing, publishing, decisions).
