# SDI-12 node setup tool

A web page that sets up a **Dragino SDI-12-LB/LS** LoRaWAN node and its SDI-12 sensors over Bluetooth, from a laptop or an Android phone, with no AT commands typed by hand. It was built at the ECU Water Resources Center for field techs and students, and keeps an **Advanced** tab with every tool for lab staff.

**Live version:** https://0xe16.github.io/sdi-12-automation/ (Chrome or Edge on desktop or Android; it keeps working offline after one visit).

To look around without hardware, open the page and choose **Practice without hardware**: a simulated node answers like the real one. Sensor types you name in practice are forgotten when you use a real node.

## What it does

1. **Connect** to the node over Web Bluetooth (press its button for 1–3 s, pick it by its ID, enter the PIN from its label).
2. **Check the node**: read its settings and find the sensors on the wire.
3. **Add sensors** one at a time (every new sensor ships at address 0, so each one is moved to a free number). Unknown sensor types are learned from one reading.
4. **Review** the setup: interval, warm-up, data size.
5. **Send** it to the node and read every setting back.
6. **Test reading**: press the node's button and check the stored reading.
7. **Paperwork**: a printable sheet, a spreadsheet, the setup file, and the decoder to paste into The Things Stack.

A saved setup file can also set up a node automatically, and **Check a node** compares a deployed node with its paperwork.

## What it assumes

- **Node:** Dragino SDI-12-LB or -LS, firmware v1.3.0 or later (tested on US915 v1.3.2).
- **Network:** US915, sub-band 2 (`LAB_SUBBAND` in `code/src/core.js`), data rate DR3, The Things Stack. Other regions and network servers aren't supported yet. Send asks before it changes a node that is on another sub-band.
- **Decoder:** the lab's own Things Stack payload formatter (`code/src/formatter-master.js`). Each node gets a copy with its sensors filled in. If a payload is shorter than the decoder expects, it returns the battery and a warning but no sensor values, so readings are never stored under the wrong sensor.
- **Browser:** Chrome or Edge with Web Bluetooth. iPhone and iPad (Safari) can't use Web Bluetooth.
- **Sensor types:** the app starts with none. They're learned from a reading, made by hand, or imported from a file another lab saved with **Save sensor models**. The app asks before a file replaces a type you already have with a different one.

## Repository map

| Path | What it is |
|---|---|
| `code/src/core.js` | All the logic, with no page code: config generator, decoder generator, AT command client, simulated node, exports. |
| `code/src/ble.js` | Web Bluetooth link to the node. |
| `code/src/page-guided.html`, `ui-guided.js` | The guided steps (the main page). |
| `code/src/page-v3.html`, `ui-v3.js`, `advanced.css` | The Advanced tab (also built on its own as `sdi12-node-setup-v3.html`). |
| `code/src/formatter-master.js` | The lab's Things Stack payload formatter. |
| `code/build.js` | Builds the single-file pages and the website in `code/dist/`. |
| `code/serve.js` | Builds, then serves the website on localhost. |
| `code/tests-core.js`, `code/ui-test-*.js` | Tests (see below). |
| `fixtures/` | Test data and an older version of the lab formatter (used by one test). |

## Node rules the generator follows

Each of these was learned on the bench. Changing the code must not break them.

- Send `AT+ADR=0` **before** `AT+DR=3`. At the slowest data rate a payload over 11 bytes arrives in The Things Stack empty, while the node's own log looks fine.
- `AT+ALLDATAMOD=1` is required for `DATACONV` (with 0 the payload is all zeros). Concurrent (`C!`) start slots then need `sendD0=2`.
- Clear all slots first (`AT+CMDEAR=1,15`), write every slot used, then read everything back. Leftover `DATACONV`/`DATACUT` slots from an old setup silently add zero bytes. `DATACUT` must be `0,0,0` on `DATACONV` slots, because it takes priority.
- Payload size = 3 + the sum of the `DATACONV` widths, at most 242 bytes at DR3. Each stored record keeps at most 55 bytes of sensor data, so the Test reading can only confirm payloads up to that size.
- Up to 9 sensors at addresses 1–9 and 15 command slots: a concurrent sensor uses 2, a sequential one 1. One `DATACONV` holds at most 5 numbers.
- Concurrent layout: all `aC!` starts first (the last one waits longest), then one read per sensor in address order, so the payload is in address order.
- `DATACONV` drops decimal points and pads missing numbers with 0, so decoder divisors must match the decimals the sensor prints. An all-zero sensor group means "no reading".
- An absent sensor address answers `OK` after about 6 s with no data. A **timeout is never "no sensor"**: the node itself didn't answer. Scans and re-addressing never add, drop or move a sensor on a timeout.
- `AT+CFGDEV` powers the sensor per command, so test with `AT+CFGDEV=1C!,3,1` (start, wait and read in one command), not a separate `C!` and `D0!`.
- `AT+PLDTA=n` counts storage slots, not records: use n ≥ 10.
- Firmware v1.3.0 or later is needed for `DATACONV` and `sendD0=2` (older firmware gets a warning, never a block).
- `ATZ` and `AT+FDR` restart the node and close the Bluetooth link; the app expects that and reconnects. `AT+FDR` keeps the LoRaWAN keys and the 15 command slots but resets the sub-band to 0, so the node can't join until `AT+CHE=2` and `ATZ` (the app does this after its Factory reset command, and offers it on the Send step).
- A reply can come up to about 10 s late. After a command times out, the app waits for that late reply before it sends the next one, because most replies don't say which command they answer.
- `AT+TDC` is in milliseconds; the app allows 1 to 35791 minutes, which fits a signed 32-bit number.

## Features that must stay

`code/ui-test-parity.js` has a check for each of these (except the decoder rules, tested in `tests-core.js`).

- **Connection:** Web Bluetooth with an optional, remembered name filter; the simulated node. Nothing is sent before the PIN, and the PIN goes first; a wrong PIN stops; the PIN is resent automatically when the node asks again, never saved, and shown as `(PIN)`. Old firmware only warns. Adjustable timeouts, line ending, PIN format and Bluetooth chunking. A dropped link fails every waiting command with "Not connected".
- **Sensors:** address a new sensor (found at 0, moved to the next free number); scan the bus (identify, test `C!` then `M!`, add only on request, ask before replacing a different serial); re-address any sensor to 1–9 or back to 0; learn an unknown type from one reading; edit, create, import, save and delete sensor types; add a sensor without scanning; force-save after a warning; quick mode.
- **Config and send:** interval and warm-up; generated AT commands with the byte budget and slot count; the read-mode suggestion when slots run out; read and compare with the node; push and read back all 51 settings; verify only; config ID (a fingerprint of the commands); save and load setup files.
- **Exports:** CSV, printable sheet (with the full decoder as an appendix), decoder `.js` and Copy decoder. No PINs or keys in any export.
- **Decoder:** each node's decoder is the lab's master formatter with minimal edits (the sensor list, a new type only for sensors the master doesn't already decode, and the battery fix `& 0x7FFF`), every master line kept in order. Value names are `PREFIX_address_field` with more than one sensor, otherwise just `field`; they become ThingsBoard keys, so they must not change.
- **Console:** shows every line sent and received (only the PIN masked), command history, a list of common commands (including restart and factory reset, with a confirmation), and saved custom commands.

## Run it locally

You need [Node.js](https://nodejs.org/) 18 or later; nothing else needs installing to run it.

```bash
cd code
node serve.js
```

It builds the page and prints a `http://localhost:…` address. Web Bluetooth and offline mode both work on localhost. `node build.js` alone writes `code/sdi12-node-setup.html`, a single file you can also open straight from disk.

## Tests

Core tests (no installs):

```bash
cd code
node tests-core.js
```

The page tests drive Chrome with Playwright against the simulated node, including a pretend Bluetooth device. Install once, then run everything:

```bash
cd code
npm install
npx playwright install chromium
npm test
```

`npm run test:guided`, `npm run test:parity` and `npm run test:v3` run one suite each. `ui-test-parity.js` has one check per feature that must never be lost (the checklist under [Features that must stay](#features-that-must-stay)). `ONLY=<text>` runs just the checks whose names match, and `CHROME_PATH=<path>` uses an installed Chrome instead of Playwright's.

The GitHub workflow runs all of these on every push to `main` and publishes only if they all pass.

## Deploying

The site is two static files, `code/dist/index.html` (everything inlined: scripts, styles, logo) and `code/dist/sw.js` (the offline cache). They come from `node code/build.js`, and any static host works if it serves them over **HTTPS**, which Web Bluetooth and the service worker need. The page works under any path.

### GitHub Pages (how it's published today)

`.github/workflows/pages.yml` runs the core tests, builds, and publishes `code/dist/` on every push to `main`.

### Azure Static Web Apps

A starting point, not yet tried by us:

1. In the Azure portal, create a **Static Web App** (the Free plan is enough) and link it to your copy of this repository. When asked for the build details choose **Custom**, with app location `code/dist` and no API.
2. Azure adds a workflow to the repository. Edit it so the site is built before it is uploaded:
   ```yaml
   - uses: actions/setup-node@v4
     with:
       node-version: 22
   - run: node code/tests-core.js && node code/build.js   # add the page tests too: see .github/workflows/pages.yml
   - uses: Azure/static-web-apps-deploy@v1
     with:
       azure_static_web_apps_api_token: ${{ secrets.AZURE_STATIC_WEB_APPS_API_TOKEN }}
       action: upload
       app_location: code/dist
       skip_app_build: true
   ```
3. Things to watch:
   - **Content-Security-Policy:** if your organization adds one, it must allow inline scripts and styles (`'unsafe-inline'`) and `data:` images, because the page is one self-contained file.
   - **Caching:** `sw.js` and `index.html` should not be cached for long (`Cache-Control: no-cache` is ideal), or users keep an old version. The service worker already refreshes its copy in the background.
   - The GitHub Pages workflow keeps running too. Disable it in your copy if you only want Azure.

Azure Blob Storage's static website feature also works (its web address is HTTPS).

## Keep secrets out

Never commit or share node PINs, LoRaWAN keys (AppKey etc.), API keys or lists of DevEUIs. The app never saves the PIN and masks it as `(PIN)` in its log. Exported files contain no PINs or keys. When you paste a console log anywhere, replace the node's DevEUI with a fake one such as `A840410000000000`.

## Licence

There's no licence yet, so all rights are reserved. Please ask the ECU Water Resources Center before you reuse or host a copy.
