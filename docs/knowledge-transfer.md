# Knowledge transfer: from the SDI-12 setup tool to the Modbus project

Written 2026-12-03 from the SDI-12 project (`0xe16/sdi-12-automation`). It's meant to be read by a person or a Claude session working on the earlier Modbus project, so that project can pick up what was learned here.

**How to use it:** copy this file into the Modbus repo, for example as `docs/from-sdi12-project.md`. Then go through section 8 and decide, item by item, what to bring over.

**Labels used below:**
- **[Dragino]**: learned on the SDI-12-LB node over Bluetooth. Probably the same on other Dragino LB/LS nodes, but check on the Modbus node first.
- **[SDI-12 only]**: doesn't apply to Modbus. It's kept only where the idea behind it transfers.
- Everything else is general: how the user works, how the app is built, tested and published.

I didn't have the Modbus repo when writing this, so nothing here is checked against it.

---

## 1. How the user wants to work (applies to both projects)

- **Consult on every recommendation or decision.** Give options with a short recommendation, then wait for an answer. Don't choose silently, including tooling, file formats, UX and wording.
- **Keep it simple.** When a simpler approach was asked for, the simpler one won. For example, setups are saved as files only; a library of setups loaded by ID was built and then removed.
- **The user tests the hardware by hand.** Claude can't touch the node. When behaviour is unknown, ask for specific AT commands to run and for the console output.
- **Keep a running list of what couldn't be verified,** and report it at the end of every task.
- **Never commit secrets:** no AT PINs, AppKeys, API keys or DevEUI lists in code, tests, fixtures, logs, exports or docs. Replace a real DevEUI in pasted logs with a fake one, `A840410000000000`, before anything is committed.
- **Writing style:** plain English, short sentences, no jargon in anything a field tech reads.

## 2. What was built, and the pattern worth reusing

One web page that sets up a Dragino node and its sensors over Web Bluetooth. Before it, this was done by typing AT commands by hand. It now runs in Chrome or Edge on a laptop or an Android phone.

**The parts:**

| Part | What it does | Reuse for Modbus? |
|---|---|---|
| `core.js` | All logic and no page code (no DOM): the sensor catalog, the config generator, the AT client, the fake node, the decoder generator and the exports. It's tested with plain Node. | Yes. This split made everything testable. |
| `ble.js` | The Web Bluetooth transport for Dragino's BLE UART. | Yes, if the Modbus node uses the same UART (see section 3). |
| A guided page | Plain-language steps for non-technical users. | Yes, with steps adapted. |
| An Advanced tab | The full expert tool on one page, sharing the same connection and data through a small bridge object (`window.__sdi12`). | Yes. |
| A fake node | Simulates the real node's replies, timings, quirks and stored records. It powers practice mode and every test. | Yes, strongly. |
| `build.js` | Inlines everything into **one self-contained HTML file**, and also builds a `dist/` folder for GitHub Pages with an offline service worker. | Yes. |
| `serve.js` | Serves `dist/` on localhost, with no installs and no GitHub, for testing the offline version. | Yes. |

**The guided flow, as steps:** Start → Connect → Check node → Add sensors one at a time → Review → Send (push and read back) → Test reading → Paperwork.
- **Every step** has one main button, Back, and a time estimate.
- **Plain words:** "sensor number", not "address"; "read together / one at a time", not "C!/M!"; "node ID", not "DevEUI"; "test reading", not "uplink"; "decoder", not "formatter". Technical terms stay in Advanced.
- **Errors** say what happened, the likely reason and what to do, with the raw lines behind a Details toggle.
- **A console** shows every line sent and received. It is never trimmed, and only the PIN is masked.

**"Done" for one node:**
- every setting reads back correctly;
- a button-press reading produces a stored record of the expected length;
- the decoded values look sensible.

The check in The Things Stack (FPort, SF and length in Live data) stays manual, outside the app.

**The Advanced tab:** one page with every tool visible together. The user decided not to split it into sections behind a menu. From 1200 px wide it fits the screen with three panels that scroll on their own; below that it's one column.

## 3. Dragino node behaviour learned on the bench [Dragino]

Seen on an SDI-12-LB, US915, firmware v1.3.2. Check each item on the Modbus node before relying on it. The full transcripts are in `fixtures/observed-node-behavior.md` in the SDI-12 repo.

**Bluetooth**
- **The UART:** service `FFE0`, characteristic `FFE1`. Writes go in chunks of 20 bytes or less, queued so they never overlap. A write that isn't acknowledged within 5 s is treated as a dropped link.
- **The Bluetooth name is the node's DevEUI.** That's why the Bluetooth list and connection status count as private in screenshots and video.
- **Bluetooth turns on with a 1–3 s button press.** Don't describe LED colours in instructions: the blue light only blinks while joining LoRaWAN.
- **Pressing the button while connected drops the link at once.** For about 15 s afterwards the node is busy taking a reading: the PIN goes unanswered and commands get `AT_BUSY_ERROR`.
- **Connecting right after a press can fail once.** Retry up to 3 times, 3 s apart.
- **Reconnecting without the Bluetooth list** (`device.gatt.connect()` on the device chosen before) works on the real node. Keep "choose the node again" as a fallback.
- **An idle link stayed up** for 9.5 and 12 minutes. The manual's "no activity in 60 s" most likely means nobody connected within 60 s. A keep-alive (`AT+VER=?` after 20 s without traffic) is kept as a harmless safeguard.
- **Some drops have no known cause,** for example three about 2 s into a long sensor command. One time the node restarted and printed `Dragino OTA bootloader US915 v1.3`. Bluetooth comes back after a restart.
- **Only one listener per session.** An old Bluetooth session still listening made every line appear twice.

**PIN and AT protocol**
- **Nothing before the PIN.** Send the PIN line first, raw with no `AT` prefix, then `AT+VER=?`.
- **"Incorrect Password" means stop.** An already-unlocked node answers the PIN with **`AT_ERROR`**: treat that as "already unlocked" and carry on.
- **The PIN expires about 5 minutes after unlocking,** whatever the traffic and across reconnects. The node then answers a command with `Incorrect Password`. Resend the PIN automatically and retry the command. An `AT_ERROR` answer to the PIN doesn't restart the 5 minutes.
- **`AT_BUSY_ERROR` means the command was not run.** Send it again every 3 s for up to about 30 s.
- **Radio lines arrive in the middle of replies:** `***** UpLinkCounter= n *****`, `TX on freq …`, `txDone`, `RX on freq …`, `rxTimeout`. They can come between the echo and the answer. Leave them out of replies but show them in the console. Each one should restart the reply timeout, because the node can answer about 10 s late while it sends its own uplink.
- **The reply format:** an echo of the command, then the answer, then a blank line, then `OK`. Setting values come back with trailing spaces.
- **`AT+DR=3` answers `Attention:Take effect after AT+ADR=0`.** It's harmless when `AT+ADR=0` was sent first.

**LoRaWAN and payload**
- **Send `AT+ADR=0` before `AT+DR=3`.** At the lowest data rate, a payload over 11 bytes arrived in The Things Stack as an **empty uplink** (no FPort, no payload, SF10), while the node's own log looked fine.
- **Byte budget:** up to 242 bytes at DR3.
- **The first 2 payload bytes are the battery in mV, and the top bit is an interrupt flag.** Mask it with `& 0x7FFF` in the decoder. A button press doesn't set the flag.
- **Settings outside the read-back can change the payload:** `AT+EXT`, `AT+INTMOD` and `AT+PAYVER`.

**Stored records (datalog), used by the test reading**
- **`AT+PLDTA=n,0` prints the last stored records.** n counts storage slots, not records: a 19–27-byte record uses 2–3 slots, so use n ≥ 10.
- **The output is messy:**
  - dates have no leading zeros;
  - lines break about every 256 characters, even inside a hex byte;
  - it starts with `Stop Tx events when read sensor data` and ends with `Start Tx events`.

  Parse it as a stream of tokens, not line by line.
- **A record is stored for every uplink,** even with `PNACKMD=0` and `SYNCMOD=1,0`, although the manual says both should be 1.
- **The manual says each stored record keeps at most 55 bytes of sensor data.** Longer payloads can't be fully checked this way.
- **Timing:** button press to stored record was 8–13 s with 2 sensors. Press to a checked result in the app was 19–21 s.

**The node's clock** appears to be UTC: the stored-record times were 5 hours ahead of the laptop's US Eastern time.

## 4. Rules that generalise from SDI-12 to Modbus

- **A timeout is never "nothing there".** On SDI-12 an empty address answers `OK` with no data after about 6 s; a timeout means the node itself didn't answer (busy, hung or restarting). Report a timeout as "no answer in time" and never act on it: don't add, drop or change anything. Report garbled replies too, and never guess at them. The same rule should hold for Modbus slaves.
- **Never write onto unknown state.** Read the node first, clear the old setup, write every setting used, then read **everything** back. On SDI-12, leftover slots from an old config silently added zero bytes to every reading (24 bytes in one bench case). [Dragino] The SDI-12 node has 15 command slots, each with its own settings, cleared with `AT+CMDEAR=1,15`. The Modbus node may have something similar: check.
- **Decoder divisors must match what the device actually sends.** Don't guess scaling.
- **Fingerprint the setup:** a config ID that is a short hash of the generated AT commands. The same commands always give the same ID, which matches a node to its paperwork.
- **Some testing commands power the sensor for that one command only** [SDI-12 only]. Test with a single command that starts, waits and reads at once, not with separate commands.

## 5. Decoder (payload formatter) rules

- **The lab keeps its own master decoder.** Each node gets a copy with minimal edits:
  - the configuration line;
  - new types added in the master's own style, only for devices the master can't already decode;
  - the battery mask fix.

  Every master line is kept in order, and a test checks that.
- **Output field names become ThingsBoard keys,** so they must never drift. The SDI-12 rule: `PREFIX_address_field` when there's more than one sensor, otherwise just `field`.
- **The decoder is exported as a `.js` file** ready to paste into the device's own Uplink formatter in The Things Stack. It's also included in full as the appendix of the printable sheet.
- **Not yet known:** which JavaScript version The Things Stack's formatter engine supports. Stick to plain ES5-style code.

## 6. Testing approach

- **Core tests** in plain Node for all logic: `tests-core.js`, 69 tests.
- **Browser tests** with Playwright and headless Chrome against the fake node, for the guided flow, layout and accessibility: `ui-test-guided.js`, 43 tests.
- **A feature parity suite:** one automated check per item in the "every feature must survive" checklist (43 checks). It's written **before** any restructuring and kept green throughout. It runs against both the old page and the new Advanced tab.
- **A pretend Web Bluetooth device** wraps the fake node, so the real `ble.js` runs in tests: the name filter, 20-byte packets, link drops, muted or hung commands, failed connects.
- **The fake node copies real quirks:** radio lines in replies, busy for about 15 s after a press, `AT_ERROR` to the PIN when already unlocked, `AT+PLDTA` output wrapped mid-byte. Its stored record is built from its own slots, so a leftover slot shows up as a too-long test reading, as on the bench.
- **`page.clock`** (Playwright) tests the keep-alive timing without waiting.
- **Every bench bug gets a test** that fails without the fix.
- **Layout checks:** 44 px targets, no overlaps or sideways scroll at 1440, 1280, 1200 and 390 px wide, the Advanced tab exactly one screen at 1280×800 and 1920×1080, and AA contrast in light and dark mode.
- **The bench:** a numbered checklist (`docs/bench-checklist.md`) with "Expect" lines. The user runs it and pastes the console log, and the results are written back into the docs.

## 7. Delivery, publishing and decisions

**How it's delivered**
- **A single HTML file** that works from `file://`, plus **GitHub Pages** at `https://0xe16.github.io/sdi-12-automation/`.
- **Offline:** a small service worker. After one online visit the page works offline. The cached copy opens at once, and a new version downloads in the background and shows on the next open. Paths are relative (`sw.js`, not `/sw.js`) so the site works under the repo's subpath.

**Publishing with GitHub Pages**
- `.github/workflows/pages.yml` runs the core tests, builds, and publishes `code/dist/`. It runs **only when started by hand** for now. The push-to-`main` trigger gets added once testing is done.
- A workflow that is started by hand appears in the Actions tab **only once it's on the default branch**. It had to be merged to `main` first.
- In Settings > Pages, choose Source: **GitHub Actions** and ignore the suggested workflows (Static HTML, Jekyll). The repo's own workflow is what builds the site.
- On GitHub Pro, Pages works from a private repo, but the published site itself is still public. Only Enterprise can restrict it. (This project made its repo public instead, and publishes on every push to `main`.)
- Before going public, scan the whole git history for PINs, keys and DevEUIs.

**Decisions made on the SDI-12 project** (reuse, or ask the user again for the Modbus one):
- **Users:** field techs and students who have never seen AT commands. The guided flow is the default, and the Advanced tab is one click away.
- **Platforms:** Chrome and Edge on desktop and Android only. Web Bluetooth doesn't work on iPhone or iPad; that was deferred.
- **Accessibility:** WCAG 2.2 AA basics. That means full keyboard use, labelled controls, progress announced to screen readers, 4.5:1 contrast and 44 px touch targets. The one exception is 36 px controls on the Advanced tab on short wide screens.
- **Language:** English only.
- **Branding:** ECU Water Resources Center. A purple header with the reversed (white) logo, a gold line on top, the purple carried into the tab bar, purple `#512178` for buttons and focus outlines, and gold `#FCC512` as an accent only, never for text.
- **Repo:** made public on 2026-12-02 with no licence (all rights reserved) and the ECU logo kept. Whether ECU's brand guidelines allow this use is not verified.
- **Deferred:** other regions and network servers, a "lab pack" of sensor types per lab, sharing sensor types between labs (for now they travel inside setup files), and a move to a bundler.
- **Demo video:** about 9 minutes for every audience, in the user's own voice. The script is `docs/video-script.md` and the recording checklist is `docs/recording-checklist.md`. Practice mode is fast, so there are no waits to cut.

## 8. Suggested way to bring this into the Modbus project

Each step is a decision for the user. Present the options and wait.

1. **Check the Dragino facts in section 3 on the Modbus node.** Ask the user to connect and run, pasting the console each time:
   - the PIN, then `AT+VER=?`;
   - the PIN again (does it answer `AT_ERROR`?);
   - `AT+PLDTA=10,0`;
   - `AT+PNACKMD=?` and `AT+SYNCMOD=?`;
   - a button press while connected (does the link drop?);
   - one command after waiting 5 minutes (does it answer `Incorrect Password`?).
2. **Compare the Modbus tool with the pattern in section 2:**
   - Is the logic separate from the page?
   - Is there a fake node?
   - Are there tests?
   - Is it one file?
   - Does it work offline?

   Then list what's missing.
3. **Write a feature checklist for the Modbus tool and turn it into parity tests** before changing its structure.
4. **Bring over the AT client behaviours** in section 3: PIN first, `AT_ERROR`, PIN resend, busy retry, radio-line filtering, timeout restarts, a timeout never meaning "nothing there", one listener per session, connect retry and reconnect without the list.
5. **Then decide** whether the Modbus tool gets the same guided flow, test reading, paperwork and Advanced tab, or shares one app with the SDI-12 tool, for example a choice of node type on the start page.
6. **Keep the SDI-12 repo's `CLAUDE.md` as the source of truth** for anything not covered here.
