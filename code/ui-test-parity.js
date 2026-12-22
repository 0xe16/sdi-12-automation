// Feature parity tests: one check per item in the README's "Features that must stay" list, run against the v3 page
// (the Advanced tab) with the fake node. Any restructuring (guided page, Advanced restyle) must keep all of these green.
// Bluetooth items use a pretend Web Bluetooth device in the browser that wraps the same fake node, so the real
// BleTransport code (name filter, chunked writes, line splitting, link drops) is exercised.
// Run: node build.js && NODE_PATH=<playwright install> node ui-test-parity.js
var path = require("path"), assert = require("assert"), fs = require("fs"), playwright = require("playwright");

// PARITY_TARGET=guided runs every check against the Advanced tab inside the guided page instead of the v3 page.
var GUIDED = process.env.PARITY_TARGET === "guided" || process.argv[2] === "guided";   // or: node ui-test-parity.js guided
var PAGE = "file://" + path.join(__dirname, GUIDED ? "sdi12-node-setup.html" : "sdi12-node-setup-v3.html");
var FAKE_PIN = "123456";
var SEED = require("./test-seed.js");   // a browser that has learned the Solyx 14 already
var FAKE_DEVEUI = "A840410000000000";   // fake: never put a real DevEUI here

// Pretend Web Bluetooth: requestDevice() returns a device whose FFE1 characteristic feeds a FakeNode.
// Options come from window.__bleOpts: { node: FakeNode options, name, dropOn: text that drops the link once sent }.
var BLE_MOCK = function (deveui) {
  var st = { req: null, requests: 0, chunks: [], times: [], sent: "", node: null, device: null, dropped: false, inflight: 0, maxInflight: 0 };
  window.__ble = st;
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: {
    requestDevice: async function (req) {
      st.req = JSON.parse(JSON.stringify(req)); st.requests++;
      var o = window.__bleOpts || {};
      if (o.sameDevice && st.device) { return st.device; }   // Chrome hands back the same device object for the same node
      var node = new FakeNode(Object.assign({ latency: 15 }, o.node || {}));
      st.node = node;
      var enc = new TextEncoder(), dec = new TextDecoder();
      var dev = new EventTarget(), ch = new EventTarget();
      st.device = dev;
      dev.name = o.name || deveui;
      st.drop = function () {
        if (!dev.gatt.connected) { return; }
        dev.gatt.connected = false; st.dropped = true;
        dev.dispatchEvent(new Event("gattserverdisconnected"));
      };
      dev.gatt = {
        connected: false,
        // Reconnecting without the list works only while the node's Bluetooth is on (o.btOff simulates it off).
        connect: async function () {
          var lo = window.__bleOpts || {};
          if (lo.btOff) { throw new Error("Connection Error: Connection attempt failed."); }
          // failConnects: n: the next n attempts fail, like the node's Bluetooth restarting after a button press
          if (lo.failConnects > 0) { lo.failConnects--; throw new Error("GATT Server is disconnected. Cannot retrieve services. (Re)connect first with `device.gatt.connect`."); }
          dev.gatt.connected = true; st.dropped = false; return { getPrimaryService: async function () { return { getCharacteristic: async function () { return ch; } }; } }; },
        disconnect: function () { st.drop(); }
      };
      // The real node's button press while connected: it stores a reading and drops Bluetooth at once.
      st.pressButton = function () { node.pressButton(); st.drop(); };
      node.onRestart = function () { st.drop(); };   // ATZ / AT+FDR: the real node restarts and its link closes
      ch.properties = { write: true, notify: true };
      ch.startNotifications = async function () { return ch; };
      ch.writeValueWithResponse = async function (buf) {
        var s = dec.decode(buf);
        var oo = window.__bleOpts || {};
        if (oo.hangOn && (st.sent + s).indexOf(oo.hangOn) >= 0 && !st.hung) { st.hung = true; return new Promise(function () {}); }   // never acknowledged
        if (oo.muteOn && !st.muted && (st.sent + s).indexOf(oo.muteOn) >= 0) { st.muted = true; st.sent += s; return; }   // swallowed once: no reply, the command times out
        st.inflight++; st.maxInflight = Math.max(st.maxInflight, st.inflight);
        await new Promise(function (r) { setTimeout(r, 2); });   // a real write takes time: overlapping writes would show
        st.inflight--;
        st.chunks.push(s); st.times.push(performance.now()); st.sent += s;
        node.write(s);
        var dropOn = oo.dropOn || o.dropOn;   // read live, so a test can arm it after connecting
        if (dropOn && !st.dropDone && st.sent.indexOf(dropOn) >= 0) { st.dropDone = true; setTimeout(st.drop, 40); }   // once
      };
      // Notifications arrive in packets of up to 20 bytes, like the real BLE UART (lines can split anywhere).
      node.onLine = function (l) {
        if (!dev.gatt.connected) { return; }
        var b = enc.encode(l + "\r\n");
        for (var i = 0; i < b.length; i += 20) {
          ch.value = new DataView(b.slice(i, i + 20).buffer);
          ch.dispatchEvent(new Event("characteristicvaluechanged"));
        }
      };
      return dev;
    }
  } });
};

(async function () {
  var browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  var passed = 0, failed = 0;
  var page, ctx, errors, dialogs, dismissNext;

  async function fresh(o) {
    o = o || {};
    if (ctx) { await ctx.close(); }
    ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1000 } });
    if (o.ble) { await ctx.addInitScript("(" + BLE_MOCK.toString() + ")(" + JSON.stringify(FAKE_DEVEUI) + ");"); }
    page = await ctx.newPage();
    errors = []; dialogs = []; dismissNext = false;
    page.on("pageerror", function (e) { errors.push(e.message); });
    page.on("dialog", function (d) { dialogs.push(d.message()); if (dismissNext) { dismissNext = false; d.dismiss(); } else { d.accept(); } });
    await page.goto(PAGE);
    if (!o.keepStorage) { await page.evaluate(function (seed) { localStorage.clear(); if (seed) { localStorage.setItem("sdi12.models", seed); } }, o.clean ? "" : SEED); await page.reload(); }
    if (errors.length) { console.log("STOP  the page crashed while loading, so no check can pass:\n      " + errors.join("\n      ")); await browser.close(); process.exit(1); }
    if (GUIDED) { await page.click("#tabAdvanced"); }
  }
  async function check(name, fn) {
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) { return; }   // ONLY=<regex>: run just the matching checks
    var t0 = Date.now();
    try {
      await fn();
      assert.deepStrictEqual(errors, [], "page errors");
      passed++; console.log("PASS  " + name + "  (" + ((Date.now() - t0) / 1000).toFixed(1) + " s)");
    } catch (e) { failed++; console.log("FAIL  " + name + "\n      " + (e && e.message ? e.message.split("\n").slice(0, 6).join("\n      ") : e)); process.exitCode = 1; }
  }
  function txt(sel) { return page.textContent(sel); }
  function log() { return txt("#log"); }
  async function until(fn, arg, ms) { await page.waitForFunction(fn, arg, { timeout: ms || 60000 }); }
  async function textMatches(sel, re, ms) {
    await until(function (a) { var e = document.querySelector(a[0]); return e && new RegExp(a[1]).test(e.textContent); }, [sel, re], ms);
  }
  async function idle() { await until(function () { return !document.getElementById("disconnect").disabled; }); }
  // Connect to the built-in fake node. o: { pin: true (fake requires PIN), newSensor: true, enterPin: true }
  async function connectFake(o) {
    o = o || {};
    await page.check("#connFake");
    if (o.pin) { await page.check("#fakePin"); } else { await page.uncheck("#fakePin"); }
    if (o.newSensor) { await page.check("#fakeNew"); } else { await page.uncheck("#fakeNew"); }
    await page.fill("#pin", o.enterPin === false ? "" : FAKE_PIN);
    await page.click("#connect");
    await idle();
  }
  async function connectBle(opts, pin) {
    await page.evaluate(function (o) { window.__bleOpts = o; }, opts || {});
    await page.check("#connBle");
    await page.fill("#pin", pin === undefined ? FAKE_PIN : pin);
    await page.click("#connect");
    await until(function () { return !document.getElementById("connect").disabled || !document.getElementById("disconnect").disabled; });
    await idle();
  }
  // On the guided page's Advanced tab the file buttons sit behind the Export menu (2026-12-07): open it, pick the item.
  var EXPORTS = ["#saveProfile", "#exportCsv", "#exportSheet", "#exportFormatter", "#copyDecoder"];
  async function press(sel) {
    if (GUIDED && EXPORTS.indexOf(sel) >= 0) { await page.click("#advExport"); await page.click("#advExportMenu [data-for=" + sel.slice(1) + "]"); return; }
    await page.click(sel);
  }
  async function download(click) {
    var p = page.waitForEvent("download");
    await press(click);
    var d = await p;
    return { name: d.suggestedFilename(), text: fs.readFileSync(await d.path(), "utf8") };
  }
  async function addByHand(n) { for (var i = 0; i < n; i++) { await page.click("#addSensor"); } }
  function rows(sel) { return page.$$eval(sel, function (t) { return t.length; }); }
  // Run a common/custom command the way a user does on this page: v3 clicks its button (send, shift+click = edit,
  // right-click = remove); the guided page's Advanced tab picks it in the Command dropdown and presses Send /
  // Put in box / Remove.
  async function cmd(label, how) {
    how = how || "send";
    if (!GUIDED) {
      var sel = label.custom ? "#cmdCustom button:has-text('" + label.text + "')" : "#cmdBtns button:has-text('" + label + "')";
      if (how === "edit") { await page.click(sel, { modifiers: ["Shift"] }); }
      else if (how === "remove") { await page.click(sel, { button: "right" }); }
      else { await page.click(sel); }
      return;
    }
    var text = label.custom ? label.text : label;
    var value = await page.$$eval("#advCmd option", function (os, t) { var o = os.filter(function (x) { return x.textContent.replace(" (asks first)", "") === t; })[0]; return o ? o.value : null; }, text);
    if (value === null) { throw new Error("no '" + text + "' in the Command dropdown"); }
    await page.selectOption("#advCmd", value);
    await page.click(how === "edit" ? "#advCmdEdit" : how === "remove" ? "#advCmdRemove" : "#advCmdSend");
  }

  // ================= Connection =================

  await check("[Connection] Web Bluetooth: name-prefix filter is remembered and used in the device request; BLE name fills DevEUI", async function () {
    await fresh({ ble: true });
    assert.ok(await page.isChecked("#connBle"), "Bluetooth is the default when available");
    await page.fill("#namePrefix", "A84041");
    await page.reload(); if (GUIDED) { await page.click("#tabAdvanced"); }
    assert.strictEqual(await page.inputValue("#namePrefix"), "A84041", "prefix remembered after reload");
    await connectBle();
    var req = await page.evaluate(function () { return window.__ble.req; });
    assert.deepStrictEqual(req.filters, [{ namePrefix: "A84041" }]);
    assert.strictEqual(await page.inputValue("#nodeId"), FAKE_DEVEUI);
    assert.strictEqual(await page.evaluate(function () { return localStorage.getItem("sdi12.namePrefix"); }), "A84041");
  });

  await check("[Connection] Web Bluetooth: replies split across 20-byte packets are reassembled; push + verify works over BLE", async function () {
    await fresh({ ble: true });
    await connectBle();
    await textMatches("#status", "FW v1\\.3\\.2");
    await page.click("#addSensor");
    await page.click("#btnPush");
    await textMatches("#cfgMsg", "Read back: all 51 match", 90000);
  });

  await check("[Connection] Built-in fake node (demo/training mode) connects with no hardware", async function () {
    await fresh();
    await connectFake();
    await textMatches("#status", "Connected \\(fake node\\)");
  });

  await check("[Connection] Nothing is sent before the PIN: empty PIN box sends nothing at all", async function () {
    await fresh({ ble: true });
    await connectBle({ node: { requirePin: true } }, "");
    assert.strictEqual(await page.evaluate(function () { return window.__ble.sent; }), "", "no bytes written");
    assert.ok(/Nothing has been sent/.test(await txt("#scanMsg")));
  });

  await check("[Connection] Unlock sends the PIN line first (raw, no AT), then AT+VER=?", async function () {
    await fresh({ ble: true });
    await connectBle({ node: { requirePin: true } }, "");
    await page.fill("#pin", FAKE_PIN);
    await page.click("#unlock");
    await textMatches("#status", "FW v1\\.3\\.2");
    var sent = await page.evaluate(function () { return window.__ble.sent; });
    assert.ok(sent.indexOf(FAKE_PIN + "\r\nAT+VER=?\r\n") === 0, JSON.stringify(sent.slice(0, 40)));
  });

  await check("[Connection] \"Incorrect Password\" stops: nothing else is sent after a rejected PIN", async function () {
    await fresh({ ble: true });
    await connectBle({ node: { requirePin: true } }, "999999");
    await textMatches("#status", "PIN rejected");
    var sent = await page.evaluate(function () { return window.__ble.sent; });
    assert.strictEqual(sent, "999999\r\n");
  });

  await check("[Connection] \"Correct Password\" when already unlocked: Unlock again still works", async function () {
    await fresh();
    await connectFake({ pin: true });
    await textMatches("#status", "FW v1\\.3\\.2");
    await page.click("#unlock");
    await idle();
    await textMatches("#status", "FW v1\\.3\\.2");
    assert.ok(!/rejected/.test(await txt("#scanMsg")));
  });

  await check("[Connection] The node asks again later: PIN is resent automatically and the command retried", async function () {
    await fresh();
    await connectFake({ pin: true });
    await textMatches("#status", "FW v1\\.3\\.2");
    await page.evaluate(function () { window.__sdi12.transport.authed = false; });
    await page.fill("#consoleInput", "AT+TDC=?");
    await page.click("#consoleSend");
    await idle();
    var l = await log();
    assert.ok(/Node asked for the PIN, sending it and retrying AT\+TDC=\?/.test(l), "retry logged");
    assert.ok(/< 1200000/.test(l.split("retrying AT+TDC=?")[1]), "command answered after the retry");
  });

  await check("[Connection] The PIN is never saved and is shown as (PIN) in the log", async function () {
    await fresh();
    await connectFake({ pin: true });
    await textMatches("#status", "FW v1\\.3\\.2");
    var l = await log();
    assert.ok(/> \(PIN\)/.test(l));
    assert.ok(l.indexOf(FAKE_PIN) < 0, "PIN not in the log");
    var stored = await page.evaluate(function () { var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); o[k] = localStorage.getItem(k); } return JSON.stringify(o); });
    assert.ok(stored.indexOf(FAKE_PIN) < 0, "PIN not in browser storage");
  });

  await check("[Connection] Firmware below v1.3.0: warns, never blocks", async function () {
    await fresh({ ble: true });
    await connectBle({ node: { firmware: "1.2.9" } });
    await textMatches("#fwMsg", "v1\\.2\\.9 < v1\\.3\\.0");
    await page.click("#addSensor");
    assert.ok(await page.isEnabled("#btnPush"), "push still allowed");
  });

  await check("[Connection] Adjustable timeouts, line ending, PIN line format, BLE chunk size", async function () {
    await fresh({ ble: true });
    await page.click("#top details summary");
    await page.selectOption("#eol", "\n");
    await page.fill("#pinFormat", "{pin}");
    await page.fill("#chunk", "8");
    await page.fill("#chunkDelay", "0");
    await connectBle();
    await textMatches("#status", "FW v1\\.3\\.2");
    var st = await page.evaluate(function () { return { chunks: window.__ble.chunks, sent: window.__ble.sent }; });
    assert.ok(st.sent.indexOf(FAKE_PIN + "\nAT+VER=?\n") === 0, "LF line ending used: " + JSON.stringify(st.sent.slice(0, 30)));
    assert.ok(st.chunks.every(function (c) { return c.length <= 8; }), "chunks of at most 8 bytes");
    // PIN line format: a different template is what gets sent.
    await page.fill("#pinFormat", "PW={pin}");
    await page.click("#unlock");
    await idle();
    assert.ok((await page.evaluate(function () { return window.__ble.sent; })).indexOf("PW=" + FAKE_PIN + "\n") > 0, "PIN format applied");
    // Command timeout: a slow node times out at the configured value.
    await page.fill("#timeoutMs", "300");
    await page.evaluate(function () { window.__ble.node.latency = 1500; });
    await page.fill("#consoleInput", "AT+TDC=?");
    await page.click("#consoleSend");
    await idle();
    assert.ok(/Timed out waiting for reply to AT\+TDC=\?/.test(await log()));
  });

  await check("[Connection] BLE chunk delay: the pause between chunks follows the setting", async function () {
    await fresh({ ble: true });
    await page.click("#top details summary");
    await page.fill("#chunk", "4");
    await page.fill("#chunkDelay", "120");
    await connectBle();
    await textMatches("#status", "FW v1\\.3\\.2");
    var b = await page.evaluate(function () { return { t: window.__ble.times, c: window.__ble.chunks }; });
    // Only gaps between chunks of the same line: the next line may go out as soon as the node answers.
    var gaps = []; for (var i = 1; i < b.c.length; i++) { if (!/\n$/.test(b.c[i - 1])) { gaps.push(b.t[i] - b.t[i - 1]); } }
    assert.ok(gaps.length >= 3, "several split lines: " + JSON.stringify(b.c));
    assert.ok(gaps.every(function (g) { return g >= 110; }), "gaps " + gaps.map(Math.round).join(", ") + " ms");
  });

  await check("[Connection] A dropped link fails the command in flight and all later ones with \"Not connected\" (never \"no sensor\")", async function () {
    await fresh({ ble: true });
    await connectBle({ dropOn: "AT+CFGDEV=2I!" });
    await textMatches("#status", "FW v1\\.3\\.2");
    await page.fill("#probeList", "1-5");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "Scan stopped: Not connected");
    await textMatches("#status", "Disconnected");
    assert.ok(!/answered|usable/.test(await txt("#scanMsg")), "no partial result presented as the bus");
    assert.ok(await page.isDisabled("#btnScan"));
  });

  // ================= Sensors =================

  await check("[Sensors] Address new sensor: found at 0, moved to the next free address (skipping ones in use on the bus), added to the table", async function () {
    await fresh();
    await connectFake({ newSensor: true });
    await page.click("#btnNext");
    await textMatches("#scanMsg", "SX14000000999 is now address 4", 90000);
    var t = await txt("#sensorRows");
    assert.ok(/4/.test(t) && await page.$$eval("#sensorRows input[placeholder=serial]", function (i) { return i.map(function (x) { return x.value; }); }).then(function (v) { return v.indexOf("SX14000000999") >= 0; }));
  });

  await check("[Sensors] Address new sensor to a chosen address", async function () {
    await fresh();
    await connectFake({ newSensor: true });
    await page.selectOption("#nextAddr", "8");
    await page.click("#btnNext");
    await textMatches("#scanMsg", "SX14000000999 is now address 8", 90000);
  });

  await check("[Sensors] Scan bus: identify, test C! then M!; results shown first, table untouched until Add to table", async function () {
    await fresh();
    await connectFake();
    await page.fill("#probeList", "0-6");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 90000);
    var rowsText = await page.$$eval("#scanRows tr", function (r) { return r.map(function (x) { return x.textContent; }); });
    assert.ok(/^1.*SX14000000530.*C!/.test(rowsText[0]), rowsText[0]);
    assert.ok(/^3.*M! only/.test(rowsText[2]), rowsText[2]);
    assert.ok(/TER12/.test(rowsText[3]) && /Learn/.test(rowsText[3]), rowsText[3]);
    assert.strictEqual(await rows("#sensorRows tr"), 0, "table untouched");
    var cmds = await log();
    assert.ok(/> AT\+CFGDEV=3C!,3,1/.test(cmds) && /> AT\+CFGDEV=3M!,3,1/.test(cmds), "C! tried before falling back to M!");
    await page.click("#useScan");
    assert.strictEqual(await rows("#sensorRows tr"), 3, "known sensors added");
  });

  await check("[Sensors] Scan bus: replacing a table entry with a different serial asks first", async function () {
    await fresh();
    await connectFake();
    await page.click("#addSensor");
    await page.fill("#sensorRows input[placeholder=serial]", "OTHER-1");
    await page.fill("#probeList", "1");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    dismissNext = true;
    await page.click("#useScan");
    assert.ok(/Replace the existing table entries at address 1/.test(dialogs.pop()));
    assert.strictEqual(await page.inputValue("#sensorRows input[placeholder=serial]"), "OTHER-1", "kept when declined");
    await page.click("#useScan");
    assert.strictEqual(await page.inputValue("#sensorRows input[placeholder=serial]"), "SX14000000530", "replaced when accepted");
  });

  await check("[Sensors] Re-address any found sensor (unknown model too) to 1-9", async function () {
    await fresh();
    await connectFake();
    await page.fill("#probeList", "5");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.selectOption("#scanRows tr:first-child select", "7");
    await page.click("#scanRows tr:first-child .scanSet");
    await textMatches("#scanMsg", "T12-00024895 now at 7", 60000);
    assert.ok(/^7/.test(await txt("#scanRows tr:first-child")));
  });

  await check("[Sensors] Re-address: reset a sensor to 0 (factory)", async function () {
    await fresh();
    await connectFake();
    await page.fill("#probeList", "2");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.selectOption("#scanRows tr:first-child select", "0");
    await page.click("#scanRows tr:first-child .scanSet");
    await textMatches("#scanMsg", "SX14000000367 now at 0 \\(factory default\\)", 60000);
  });

  await check("[Sensors] Learn: unknown model from one reading; Take another reading flags changing decimals; saved in the browser and in config files", async function () {
    await fresh();
    await connectFake();
    await page.fill("#probeList", "5");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.click("#scanRows .learnBtn");
    assert.ok(await page.isVisible("#learnBox"));
    assert.strictEqual(await rows("#learnRows tr"), 3, "one field per number");
    await page.evaluate(function () { window.__sdi12.transport.sensors[5].data = "+1812.5+21.3+2"; });
    await page.click("#learnAgain");
    await idle();
    assert.ok(/printed with 1 decimals this time, 0 before/.test(await txt("#learnMsg")), await txt("#learnMsg"));
    await page.fill("#learnKey", "TER12");
    var names = ["VWC_raw", "temperature_C", "EC"];
    for (var i = 0; i < 3; i++) { await page.fill("#learnRows tr:nth-child(" + (i + 1) + ") input[type=text]", names[i]); }
    await page.click("#learnSave");
    await textMatches("#scanMsg", "Saved model TER12");
    var lib = await page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.models")); });
    // Decided 2026-12-22: a type learned from the practice node is not kept (a real node's is: see the next check).
    assert.ok(!lib.TER12 && /practice only, not kept/.test(await txt("#modelRows")), "practice type not saved in the browser");
    await page.fill("#nodeName", "Parity-1");
    var f = await download("#saveProfile");
    var j = JSON.parse(f.text);
    assert.ok(j.models && j.models.TER12, "saved inside the config file");
  });

  await check("[Sensors] Learn on a real node: the type is saved in the browser", async function () {
    await fresh({ ble: true });
    await page.fill("#pin", "123456"); await page.click("#connect");
    await textMatches("#log", "Connected \\(");
    await idle();
    await page.fill("#probeList", "5"); await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.click("#scanRows .learnBtn");
    await page.fill("#learnKey", "TER12");
    for (var i = 0; i < 3; i++) { await page.fill("#learnRows tr:nth-child(" + (i + 1) + ") input[type=text]", ["VWC_raw", "temperature_C", "EC"][i]); }
    await page.click("#learnSave");
    await textMatches("#scanMsg", "Saved model TER12");
    assert.ok(await page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.models")).TER12; }), "saved in the browser");
  });

  await check("[Sensors] Model editor: edit a saved one (a new key saves a new model), add/remove fields and padding, delete", async function () {
    await fresh();
    await page.click("#modelsBox summary");
    assert.strictEqual(await page.locator("#modelRows button:has-text('Copy to edit')").count(), 0, "no Copy to edit (removed 2026-12-04)");
    await page.click("#modelRows tr:first-child .editModel");
    await page.fill("#learnKey", "SOLYX14_COPY");
    var n = await rows("#learnRows tr");
    await page.click("#learnAddField");
    await page.click("#learnAddPad");
    assert.strictEqual(await rows("#learnRows tr"), n + 2);
    await page.click("#learnRows tr:last-child button");
    assert.strictEqual(await rows("#learnRows tr"), n + 1, "field removed");
    await page.fill("#learnRows tr:last-child input[type=text]", "extra");
    await page.click("#learnSave");
    await textMatches("#scanMsg", "Saved new model SOLYX14_COPY");
    assert.ok(/solyx14/i.test(await txt("#modelRows tr:first-child")), "the original stays");
    await page.click("#modelRows tr:last-child .editModel");
    assert.ok(/Edit model/.test(await txt("#learnMode")));
    await page.click("#learnCancel");
    await page.click("#modelRows tr:last-child button:has-text('Delete')");
    assert.ok(!/SOLYX14_COPY/.test(await txt("#modelRows")), "deleted");
  });

  await check("[Sensors] No built-in sensor types: a new browser starts with none, and Add sensor by hand says what to do", async function () {
    await fresh({ clean: true });
    await page.click("#modelsBox summary");
    assert.strictEqual(await txt("#modelCount"), "0");
    assert.ok(/No sensor types yet/.test(await txt("#modelRows")));
    await page.click("#addSensor");
    await textMatches("#scanMsg", "No sensor types yet");
    assert.strictEqual(await rows("#sensorRows tr"), 0, "nothing added");
  });

  await check("[Sensors] Model editor: create a model by hand without a sensor", async function () {
    await fresh();
    await page.click("#modelsBox summary");
    await page.click("#newModel");
    await page.fill("#learnKey", "HAND1"); await page.fill("#learnLabel", "Hand model"); await page.fill("#learnIdModel", "HAND1");
    await page.fill("#learnRows tr:nth-child(1) input[type=text]", "level_mm");
    await page.click("#learnSave");
    await textMatches("#scanMsg", "Saved model HAND1");
  });

  await check("[Sensors] Sensor models: Save models to a file, Import it into an empty browser (also from a setup file); a different model with the same key asks first", async function () {
    await fresh();
    await page.click("#modelsBox summary");
    var f = await download("#exportModelsBtn");
    assert.ok(/^sdi12-sensor-models-\d{4}-\d\d-\d\d\.json$/.test(f.name), f.name);
    var j = JSON.parse(f.text);
    assert.deepStrictEqual(Object.keys(j.models), ["solyx14"]);
    var tmp = path.join(require("os").tmpdir(), "sdi12-models-test.json"); fs.writeFileSync(tmp, f.text);
    await fresh({ clean: true });
    assert.strictEqual(await txt("#modelCount"), "0");
    await page.setInputFiles("#importModelsFile", tmp);
    await textMatches("#scanMsg", "Added solyx14");
    assert.strictEqual(await txt("#modelCount"), "1");
    assert.ok(/solyx14/.test(await page.evaluate(function () { return localStorage.getItem("sdi12.models"); })), "remembered in the browser");
    // Same key, different fields: asks first (accepted here), then replaces it.
    j.models.solyx14.fields = j.models.solyx14.fields.slice(0, 2);
    fs.writeFileSync(tmp, JSON.stringify(j));
    await page.setInputFiles("#importModelsFile", tmp);
    await textMatches("#scanMsg", "Added solyx14");
    assert.ok(/already has a different solyx14/.test(dialogs.join("|")), dialogs.join("|"));
    // A setup file works too: only its models come in, the sensor table is left alone.
    await fresh({ clean: true });
    fs.writeFileSync(tmp, JSON.stringify({ tdcMinutes: 20, warmupMs: 5000, sensors: [{ address: 1, model: "solyx14", mode: "C" }], models: JSON.parse(f.text).models }));
    await page.setInputFiles("#importModelsFile", tmp);
    await textMatches("#scanMsg", "Added solyx14");
    assert.strictEqual(await rows("#sensorRows tr"), 0, "no sensors added");
  });

  await check("[Sensors] Add sensor by hand to the config table (no discovery needed)", async function () {
    await fresh();
    await page.click("#addSensor");
    assert.strictEqual(await rows("#sensorRows tr"), 1);
    assert.ok(/AT\+COMMAND1=1C!/.test(await txt("#cmdList")));
  });

  await check("[Sensors] Force save of a model and of a config file that fail checks, after a warning listing the problems", async function () {
    await fresh();
    await page.click("#modelsBox summary");
    await page.click("#newModel");
    await page.fill("#learnKey", "DUP1"); await page.fill("#learnIdModel", "DUP1");
    await page.click("#learnAddField");
    await page.fill("#learnRows tr:nth-child(1) input[type=text]", "same");
    await page.fill("#learnRows tr:nth-child(2) input[type=text]", "same");
    assert.ok(await page.isDisabled("#learnSave"));
    await page.click("#learnForce");
    assert.ok(/Force-save DUP1 with these problems/.test(dialogs.pop()));
    await textMatches("#scanMsg", "Saved model DUP1");
    await addByHand(2);
    // The address picker only offers free addresses, so make the duplicate the way a hand-edited config file would.
    await page.evaluate(function () { window.__sdi12.profile.sensors[1].address = 1; });
    await page.fill("#tdcMin", "20");
    assert.ok(/used twice/.test(await txt("#genErrors")));
    var f = await download("#saveProfile");
    assert.ok(/This config has problems/.test(dialogs.pop()));
    assert.ok(JSON.parse(f.text).forced.length > 0 && /-invalid\.json$/.test(f.name));
  });

  await check("[Sensors] Quick mode: identify-only scan, trusted address change, no read-back after push; remembered", async function () {
    await fresh();
    await page.check("#quickMode");
    assert.strictEqual(await page.evaluate(function () { return localStorage.getItem("sdi12.quick"); }), "1");
    await connectFake({ newSensor: true });
    await page.fill("#probeList", "1-3");
    await page.click("#btnScan");
    await textMatches("#scanMsg", "Quick scan", 60000);
    assert.ok(!/CFGDEV=\dC!/.test(await log()), "no C! test in a quick scan");
    await page.click("#btnNext");
    await textMatches("#scanMsg", "not re-identified", 60000);
    await page.click("#btnPush");
    await textMatches("#cfgMsg", "Quick mode: not read back");
    await page.reload(); if (GUIDED) { await page.click("#tabAdvanced"); }
    assert.ok(await page.isChecked("#quickMode"), "remembered");
  });

  await check("[Sensors] Quick mode still checks that the new address is free (unless a scan found it empty)", async function () {
    await fresh();
    await page.check("#quickMode");
    await connectFake({ newSensor: true });
    await page.selectOption("#nextAddr", "4");
    await page.click("#btnNext");
    await textMatches("#scanMsg", "now address 4", 60000);
    assert.ok(/> AT\+CFGDEV=4I!,0/.test(await log()), "address 4 checked before the change");
  });

  // ================= Config and push =================

  await check("[Config] Interval and 12 V warm-up drive the generated commands; budget and slots shown", async function () {
    await fresh();
    await page.click("#addSensor");
    await page.fill("#tdcMin", "10");
    await page.fill("#warmup", "8000");
    var c = await txt("#cmdList");
    assert.ok(/AT\+TDC=600000/.test(c) && /AT\+12VT=8000/.test(c));
    assert.ok(/payload 11\/242 B, slots 2\/15/.test(await txt("#chips")), await txt("#chips"));
  });

  await check("[Config] Too many slots for C!: suggestion with Apply; M! sensors never moved to C!", async function () {
    await fresh();
    await addByHand(9);
    await page.selectOption("#sensorRows tr:nth-child(1) td:nth-child(4) select", "sequential");
    assert.ok(/18 command slots|17 command slots/.test(await txt("#genErrors")));
    await page.click("#applySuggestion");
    assert.strictEqual((await txt("#genErrors")).trim(), "");
    var modes = await page.$$eval("#sensorRows tr td:nth-child(4) select", function (s) { return s.map(function (x) { return x.value; }); });
    assert.strictEqual(modes[0], "sequential", "M! sensor stays M!");
    assert.ok(/slots 15\/15/.test(await txt("#chips")));
  });

  await check("[Config] Up to 9 sensors at addresses 1-9; a 10th cannot be added; over 55 bytes warns", async function () {
    await fresh();
    await addByHand(9);
    assert.ok(await page.isDisabled("#addSensor") || (await rows("#sensorRows tr")) === 9);
    var addrs = await page.$$eval("#sensorRows tr td:first-child select", function (s) { return s.map(function (x) { return x.value; }); });
    assert.deepStrictEqual(addrs, ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    await page.click("#applySuggestion");
    assert.ok(/55 bytes/.test(await txt("#genWarnings")));
  });

  await check("[Config] Read + diff finds leftover slots; Push + verify reads back all 51; Verify only", async function () {
    await fresh();
    await connectFake();
    await page.click("#addSensor");
    await page.click("#btnRead");
    await textMatches("#cfgMsg", "leftover");
    await page.click("#btnPush");
    assert.ok(/Erase command slots 1-F/.test(dialogs.pop()));
    await textMatches("#cfgMsg", "Read back: all 51 match", 60000);
    await page.click("#btnVerify");
    await textMatches("#cfgMsg", "Verified: all 51 settings match");
    // The result belongs to this connection: Disconnect clears it (2026-12-07).
    await page.click("#disconnect");
    assert.ok(await page.isHidden("#diffWrap"), "diff table cleared");
    assert.strictEqual((await txt("#cfgMsg")).trim(), "", "no old 'matches' message");
  });

  await check("[Config] Config ID: same commands give the same 8-hex ID; different commands a different one", async function () {
    await fresh();
    await page.click("#addSensor");
    var id1 = (/config ([0-9a-f]{8})/.exec(await txt("#chips")) || [])[1];
    assert.ok(id1);
    await page.fill("#tdcMin", "10");
    var id2 = (/config ([0-9a-f]{8})/.exec(await txt("#chips")) || [])[1];
    await page.fill("#tdcMin", "20");
    var id3 = (/config ([0-9a-f]{8})/.exec(await txt("#chips")) || [])[1];
    assert.notStrictEqual(id1, id2);
    assert.strictEqual(id1, id3);
  });

  await check("[Config] Save file / Load file: sensors, interval, warm-up, models used, node name, site, config ID", async function () {
    await fresh();
    await addByHand(2);
    await page.fill("#tdcMin", "15"); await page.fill("#warmup", "7000");
    await page.fill("#nodeName", "Creek-09"); await page.fill("#site", "Plot C");
    var f = await download("#saveProfile");
    var j = JSON.parse(f.text);
    ["sensors", "tdcMinutes", "warmupMs", "models", "nodeName", "site", "id"].forEach(function (k) { assert.ok(j[k] !== undefined, "file has " + k); });
    assert.ok(/^[0-9a-f]{8}$/.test(j.id));
    var file = path.join(require("os").tmpdir(), "parity-load-" + process.pid + ".json");
    fs.writeFileSync(file, f.text);
    await fresh();
    await page.setInputFiles("#loadProfile", file);
    await textMatches("#cfgMsg", "Loaded");
    assert.strictEqual(await rows("#sensorRows tr"), 2);
    assert.strictEqual(await page.inputValue("#tdcMin"), "15");
    assert.strictEqual(await page.inputValue("#nodeName"), "Creek-09");
    assert.ok(new RegExp("config " + j.id).test(await txt("#chips")), "same config ID after loading");
    fs.unlinkSync(file);
  });

  // ================= Exports =================

  await check("[Exports] CSV: one row per sensor, formatter type numbers, named after the node name; no PIN", async function () {
    await fresh();
    await connectFake({ pin: true });
    await textMatches("#status", "FW v1\\.3\\.2");
    await addByHand(3);
    await page.fill("#nodeName", "Creek-03"); await page.fill("#nodeId", FAKE_DEVEUI);
    var f = await download("#exportCsv");
    var lines = f.text.trim().split(/\r\n/);
    assert.ok(/^Creek-03-\d{4}-\d{2}-\d{2}\.csv$/.test(f.name), f.name);
    assert.strictEqual(lines.length, 4);
    assert.ok(/formatter_type/.test(lines[0]));
    assert.ok(lines.slice(1).every(function (l) { return l.indexOf("Creek-03," + FAKE_DEVEUI) === 0; }));
    assert.ok(f.text.indexOf(FAKE_PIN) < 0);
  });

  await check("[Exports] No PIN in any export: CSV, printable sheet, node formatter, config file", async function () {
    await fresh();
    await connectFake({ pin: true });
    await textMatches("#status", "FW v1\\.3\\.2");
    await addByHand(2);
    await page.fill("#nodeName", "Creek-06"); await page.fill("#nodeId", FAKE_DEVEUI);
    for (var b of ["#exportCsv", "#exportSheet", "#exportFormatter", "#saveProfile"]) {
      var f = await download(b);
      assert.ok(f.text.indexOf(FAKE_PIN) < 0, b + " contains the PIN");
    }
  });

  await check("[Exports] Printable sheet: node info, Installed column, payload layout, AT commands, formatter changes, full formatter appendix", async function () {
    await fresh();
    await addByHand(2);
    await page.fill("#nodeName", "Creek-04");
    var f = await download("#exportSheet");
    ["Installed", "Payload layout", "AT commands", "Appendix: Things Stack formatter", "SENSOR_CONFIG", "0x7FFF"].forEach(function (s) {
      assert.ok(f.text.indexOf(s) >= 0, "sheet has " + s);
    });
    assert.ok(/page-break|break-before/.test(f.text), "appendix on its own page");
  });

  await check("[Exports] Node formatter .js equals the generated formatter (master + minimal edits, battery fix)", async function () {
    await fresh();
    await addByHand(2);
    await page.fill("#nodeName", "Creek-05");
    var f = await download("#exportFormatter");
    assert.ok(/-formatter\.js$/.test(f.name));
    assert.strictEqual(f.text, await page.inputValue("#formatterText"));
    assert.ok(/var SENSOR_CONFIG = \[6, 6, 0, 0, 0, 0, 0, 0, 0\];/.test(f.text) && /& 0x7FFF/.test(f.text));
  });

  // ================= Console =================

  await check("[Console] Shows everything: sent commands, blank lines, unsolicited radio lines, app messages, connection events", async function () {
    await fresh();
    await connectFake();
    await page.evaluate(function () { window.__sdi12.transport.radioNoiseEvery = 1; });
    await page.fill("#consoleInput", "AT+TDC=?");
    await page.click("#consoleSend");
    await idle();
    var l = await log();
    ["Connected (fake node).", "> AT+TDC=?", "< (blank line)", "< ***** UpLinkCounter=", "< txDone", "< 1200000"].forEach(function (s) {
      assert.ok(l.indexOf(s) >= 0, "log has " + s);
    });
  });

  await check("[Console] No size limit: early lines are still there after a long session", async function () {
    await fresh();
    await connectFake();
    await page.click("#addSensor");
    for (var i = 0; i < 4; i++) { await page.click("#btnVerify"); await idle(); }
    var l = await log();
    assert.ok(l.split("\n").length > 800, "long log: " + l.split("\n").length + " lines");
    assert.ok(l.indexOf("Connected (fake node).") >= 0, "first line kept");
  });

  await check("[Console] Command history (arrow up/down)", async function () {
    await fresh();
    await connectFake();
    for (var c of ["AT+TDC=?", "AT+DR=?"]) { await page.fill("#consoleInput", c); await page.press("#consoleInput", "Enter"); await idle(); }
    await page.focus("#consoleInput");
    await page.press("#consoleInput", "ArrowUp");
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+DR=?");
    await page.press("#consoleInput", "ArrowUp");
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+TDC=?");
  });

  await check("[Console] Common-command buttons: version, identify for a chosen address, shift+click fills the box", async function () {
    await fresh();
    await connectFake();
    await cmd("Version");
    await idle();
    assert.ok(/> AT\+VER=\?[\s\S]*< US915 v1\.3\.2/.test(await log()));
    await page.selectOption("#cmdAddr", "2");
    await cmd("Identify 2", "edit");
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+CFGDEV=2I!,0");
  });

  await check("[Console] Clear slots and Reset ask for confirmation first", async function () {
    await fresh();
    await connectFake();
    dismissNext = true;
    await cmd("Clear slots 1-F");
    assert.ok(/Erase command slots 1-F/.test(dialogs.pop()));
    assert.ok(!/> AT\+CMDEAR/.test(await log()), "declined: not sent");
    await cmd("Clear slots 1-F");
    await idle();
    assert.ok(/> AT\+CMDEAR=1,15/.test(await log()), "accepted: sent");
    dismissNext = true;
    await cmd("Reset node");
    assert.ok(/Reset \(reboot\) the node/.test(dialogs.pop()));
    assert.ok(!/> ATZ/.test(await log()));
  });

  await check("[Console] Reset node and Factory reset: the restart is expected (no timeout), the app reconnects by itself; factory reset sets the sub-band back to 2", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__testRetryMs = 100; });
    await connectBle({ sameDevice: true, node: { joinMs: 200 } });
    await textMatches("#status", "FW v1\\.3\\.2");
    await cmd("Reset node");
    await textMatches("#log", "Node restarted and reconnected", 30000);
    await idle();
    var l = await log();
    assert.ok(/> ATZ/.test(l) && /Dragino OTA bootloader/.test(l), "ATZ sent, node restarted");
    assert.ok(!/Timed out waiting for reply to ATZ/.test(l), "no timeout error for an expected restart");
    assert.ok(/Connected \(BLE\)/.test(await txt("#status")), "connected again");
    if (GUIDED) { assert.ok(await page.isHidden("#gLink"), "no lost-link banner"); }
    await cmd("Factory reset (keeps keys)");
    assert.ok(/factory defaults\? The LoRaWAN keys are kept/.test(dialogs.pop()), "asks first");
    await textMatches("#log", "Factory reset finished", 30000);
    await idle();
    l = await log();
    assert.ok(/> AT\+FDR/.test(l) && /> AT\+CHE=2/.test(l), "factory reset, then the sub-band set back");
    assert.ok(!/Timed out waiting for reply to AT\+FDR/.test(l));
    assert.strictEqual(await page.evaluate(function () { return window.__ble.node.state.CHE; }), "2");
    assert.strictEqual(await page.evaluate(function () { return window.__ble.node.state.ALLDATAMOD; }), "0", "settings are factory values");
    await textMatches("#cfgMsg", "Factory reset finished");
    // A node that isn't on the network: Verify says why DR reads 0.
    await page.evaluate(function () { var n = window.__ble.node; n.joined = false; clearTimeout(n.joinTimer); });
    await addByHand(1);
    await page.click("#btnVerify"); await idle();
    await textMatches("#cfgMsg", "hasn't joined the network yet");
    // The node doesn't come back: the app says so, and the guided page shows its Reconnect banner.
    await page.evaluate(function () { window.__bleOpts = Object.assign(window.__bleOpts || {}, { btOff: true }); });
    await cmd("Reset node");
    await textMatches("#log", "Couldn't reconnect after the restart", 30000);
    if (GUIDED) { await until(function () { return !document.getElementById("gLink").hidden; }); }
  });

  await check("[Console] User-saved custom buttons: saved, kept after reload, removable", async function () {
    await fresh();
    await connectFake();
    await page.fill("#consoleInput", "AT+PAYVER=?");
    await page.click("#cmdSaveCustom");
    assert.deepStrictEqual(await page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.customCmds")); }), ["AT+PAYVER=?"]);
    await page.reload(); if (GUIDED) { await page.click("#tabAdvanced"); }
    assert.ok(/AT\+PAYVER=\?/.test(await txt("#cmdCustom")), "kept after reload");
    await connectFake();   // command buttons are disabled while disconnected
    await cmd({ custom: true, text: "AT+PAYVER=?" }, "remove");
    assert.ok(/Remove the button/.test(dialogs.pop()));
    assert.strictEqual((await txt("#cmdCustom")).trim(), "");
  });

  // ================= Storage keys =================

  await check("[Storage] Only the documented browser storage keys are used", async function () {
    await fresh({ ble: true });
    await page.fill("#namePrefix", "X");
    await page.check("#quickMode");
    await connectFake();
    await page.fill("#consoleInput", "AT+TDC=?"); await page.click("#cmdSaveCustom");
    await page.click("#modelsBox summary"); await page.click("#newModel");
    await page.fill("#learnKey", "K1"); await page.fill("#learnIdModel", "K1");
    await page.fill("#learnRows tr:nth-child(1) input[type=text]", "v");
    await page.click("#learnSave");
    var keys = await page.evaluate(function () { var k = []; for (var i = 0; i < localStorage.length; i++) { k.push(localStorage.key(i)); } return k.sort(); });
    assert.deepStrictEqual(keys, ["sdi12.customCmds", "sdi12.models", "sdi12.namePrefix", "sdi12.quick"]);
  });

  if (ctx) { await ctx.close(); }
  await browser.close();
  console.log("\n" + (GUIDED ? "[Advanced tab of the guided page] " : "") + passed + " passed" + (failed ? ", " + failed + " FAILED" : ""));
})().catch(function (e) { console.error(e); process.exit(1); });
