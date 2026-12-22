// Guided page tests: the whole flow on the practice node, the Bluetooth path through a pretend device, plain-language
// errors, and that the guided page and the Advanced tab share one connection and one sensor list.
// Run: node build.js && NODE_PATH=<playwright install> node ui-test-guided.js
var path = require("path"), assert = require("assert"), fs = require("fs"), playwright = require("playwright");

var PAGE = "file://" + path.join(__dirname, "sdi12-node-setup.html");
var FAKE_DEVEUI = "A840410000000000";   // fake: never put a real DevEUI here
// Same pretend Web Bluetooth device as the parity suite.
var src = fs.readFileSync(path.join(__dirname, "ui-test-parity.js"), "utf8");
var BLE_MOCK_SRC = src.slice(src.indexOf("var BLE_MOCK = ") + "var BLE_MOCK = ".length, src.indexOf("\n};\n", src.indexOf("var BLE_MOCK = ")) + 2);

(async function () {
  var browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  var passed = 0, failed = 0, page, ctx, errors, dialogs;
  async function fresh(o) {
    o = o || {};
    if (ctx) { await ctx.close(); }
    ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: o.width || 1280, height: 900 } });
    if (o.ble) { await ctx.addInitScript("(" + BLE_MOCK_SRC + ")(" + JSON.stringify(FAKE_DEVEUI) + ");"); }
    page = await ctx.newPage();
    errors = []; dialogs = [];
    page.on("pageerror", function (e) { errors.push(e.message); });
    page.on("dialog", function (d) { dialogs.push(d.message()); d.accept(); });
    await page.goto(PAGE);
    await page.evaluate(function (seed) { localStorage.clear(); if (seed) { localStorage.setItem("sdi12.models", seed); } }, o.clean ? "" : require("./test-seed.js")); await page.reload();
    if (errors.length) { console.log("STOP  the page crashed while loading, so no check can pass:\n      " + errors.join("\n      ")); await browser.close(); process.exit(1); }
  }
  async function check(name, fn) {
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) { return; }   // ONLY=<regex>: run just the matching checks
    var t0 = Date.now();
    try { await fn(); assert.deepStrictEqual(errors, [], "page errors"); passed++; console.log("PASS  " + name + "  (" + ((Date.now() - t0) / 1000).toFixed(1) + " s)"); }
    catch (e) { failed++; console.log("FAIL  " + name + "\n      " + (e && e.message ? e.message.split("\n").slice(0, 6).join("\n      ") : e)); process.exitCode = 1; }
  }
  function txt(sel) { return page.textContent(sel); }
  async function until(fn, arg, ms) { await page.waitForFunction(fn, arg, { timeout: ms || 60000 }); }
  async function textMatches(sel, re, ms) {
    await until(function (a) { var e = document.querySelector(a[0]); return e && new RegExp(a[1]).test(e.textContent); }, [sel, re], ms);
  }
  async function onStep(step, ms) { await until(function (s) { var e = document.querySelector("#guided [data-step=" + s + "]"); return e && !e.hidden; }, step, ms); }
  async function notBusy() { await until(function () { var b = document.querySelector("#guided [data-step]:not([hidden]) .g-foot button[data-back]"); return !b || !b.disabled; }); }
  async function download(click) {
    var p = page.waitForEvent("download"); await page.click(click); var d = await p;
    return { name: d.suggestedFilename(), text: fs.readFileSync(await d.path(), "utf8") };
  }
  async function practiceToSensors(keep) {
    await page.click("#gStartPractice");
    await onStep("connect");
    assert.strictEqual(await page.inputValue("#gPin"), "123456");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click(keep === false ? "#gCheckBtns button:has-text('Start fresh')" : "#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
  }

  await check("start screen: three plain choices, an optional saved setup file and a way to Advanced; nothing connected", async function () {
    await fresh();
    for (var id of ["#gStartSetup", "#gStartCheck", "#gStartPractice", "#gStartOpen"]) { assert.ok(await page.isVisible(id), id); }
    assert.ok(await page.isHidden("#gStartFileClear"));
    assert.ok(await page.isHidden("#advanced"));
    assert.strictEqual((await txt("#gConn")).trim(), "Not connected");
  });

  await check("start screen: a saved setup file chosen first is used by the choice pressed next, and can be dropped", async function () {
    await fresh();
    var file = { name: "two.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ tdcMinutes: 30, warmupMs: 5000, nodeName: "Saved-01",
      sensors: [{ address: 1, model: "solyx14", mode: "concurrent", ttt: 1, values: 4 }, { address: 2, model: "solyx14", mode: "concurrent", ttt: 1, values: 4 }] })) };
    await page.setInputFiles("#gLoad", file);
    await textMatches("#gStartFileName", "two.json \\(2 sensors\\)");
    assert.ok(/matches the saved setup/.test(await txt("#gStartCheckHint")));
    await page.click("#gStartFileClear");
    await textMatches("#gStartFileName", "No file chosen");
    await page.setInputFiles("#gLoad", file);
    await page.click("#gStartPractice");
    await onStep("connect");
    assert.ok(/Using the saved setup two.json/.test(await txt("#gAlert")));
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    // The practice node has sensors 1, 2, 3 and 5 (5 is a type the app doesn't know); the file has 1 and 2.
    var diff = await txt("#gCheckDiff");
    assert.ok(/differ from the saved setup two.json/.test(diff), diff);
    assert.ok(/Sensor 3 \(METER Solyx 14, serial SX14000000536\) is on the wire but not in the saved setup/.test(diff), diff);
    assert.ok(/Sensor 5 \(METER TER12/.test(diff), diff);
    assert.ok(!/Sensor 1|Sensor 2/.test(diff), "1 and 2 match: " + diff);
    await page.click("#gCheckAddExtra");
    await onStep("sensors");
    assert.ok(/\(3 of up to 9\)/.test(await txt("#gCount")), "sensor 3 added; 5 waits for its values to be named");
    assert.ok(/Sensor 5/.test(await txt("#gUnknownList")));
  });

  await check("practice: whole flow from connect to paperwork, with the stored test reading decoded", async function () {
    await fresh();
    await practiceToSensors(true);
    var list = await txt("#gSensorList");
    assert.ok(/Sensor 1: METER Solyx 14/.test(list) && /Sensor 3/.test(list), list);
    assert.ok(/Sensor 5 \(METER TER12\) is a type this app doesn't know yet/.test(await txt("#gUnknownList")));
    // Add the new sensor waiting at 0: it gets the next free number (4).
    await page.click("#gFind");
    await textMatches("#gFindMsg", "It is now sensor 4", 90000);
    assert.ok(/\(4 of up to 9\)/.test(await txt("#gCount")));
    // Name the unknown sensor's values.
    await page.click("#gUnknownList button");
    assert.ok(await page.isVisible("#gLearn"));
    assert.ok(!/Sensor 5/.test(await txt("#gUnknownList")), "no second warning while its Learn panel is open");
    var names = ["VWC_raw", "temperature_C", "EC"];
    for (var i = 0; i < 3; i++) { await page.fill("#gLearnRows tr:nth-child(" + (i + 1) + ") input", names[i]); }
    await page.click("#gLearnSave");
    await textMatches("#gFindMsg", "added sensor 5");
    assert.ok(/\(5 of up to 9\)/.test(await txt("#gCount")));
    await page.click("#gSensorsDone");
    await onStep("review");
    assert.ok(/read together/.test(await txt("#gReviewList")));
    assert.ok(/bytes per reading/.test(await txt("#gBarText")));
    await page.fill("#gNodeName", "Practice-01");
    await page.click("#gReviewNext");
    await onStep("send");
    await textMatches("#gSendSummary", "will change", 60000);
    assert.ok(/old setting/.test(await txt("#gSendSummary")), "leftover slots mentioned");
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved and checked", 90000);
    await page.click("#gSendBtns button");
    await onStep("test");
    await page.click("#gTestPressed");
    await textMatches("#gTestResult", "The test reading looks right", 30000);
    var t = await txt("#gTestResult");
    assert.ok(/SOLYX14_1_dielectric_permittivity1\.19/.test(t), t.slice(0, 300));
    assert.ok(/TER12_5_temperature_C21\.3/.test(t), "learned sensor decoded");
    await page.click("#gTestNext");
    await onStep("paperwork");
    var f = await download("#gPaperFormatter");
    assert.ok(/^Practice-01-.*-formatter\.js$/.test(f.name), f.name);
    // Copy the decoder instead of downloading it (2026-12-07): the same text, and a plain note says where to paste it.
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.click("#gPaperCopy");
    await textMatches("#gPaperMsg", "Copied. Paste it into this device's Uplink formatter");
    assert.strictEqual(await page.evaluate(function () { return navigator.clipboard.readText(); }), f.text, "copied text = the .js export");
    // The printable sheet's own Copy decoder button (on screen only, hidden when printing).
    var sh = await download("#gPaperSheet");
    var sp = await ctx.newPage();
    var shPath = path.join(require("os").tmpdir(), "sdi12-sheet-test.html"); fs.writeFileSync(shPath, sh.text);
    await sp.goto("file://" + shPath);
    await sp.evaluate(function () { return navigator.clipboard.writeText(""); });
    await sp.click("#copyF");
    await sp.waitForFunction(function () { return document.getElementById("copyF").textContent === "Copied"; });
    assert.strictEqual(await sp.evaluate(function () { return navigator.clipboard.readText(); }), f.text, "sheet copies the same decoder");
    await sp.emulateMedia({ media: "print" });
    assert.ok(await sp.isHidden("#copyF"), "Copy button not printed");
    await sp.close();
    var c = await download("#gPaperConfig");
    assert.strictEqual(JSON.parse(c.text).sensors.length, 5);
    assert.ok(c.text.indexOf("123456") < 0, "no PIN in the setup file");
  });

  await check("clean slate: no sensor types at first; naming the Solyx values once adds all three, then Find sensor knows the type", async function () {
    await fresh({ clean: true });
    await page.click("#gStartPractice");
    await onStep("connect");
    assert.ok(/on a real node about 10 s/.test(await txt("#guided")), "practice: time hints say they are for a real node");
    assert.ok(/On a real node this takes about 1–2 minutes/.test(await txt("#guided")));
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    var res = await txt("#gCheckResult");
    assert.ok(/Sensor 1: a sensor type this app doesn't know yet/.test(res), res.slice(0, 300));
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
    assert.ok(/\(0 of up to 9\)/.test(await txt("#gCount")));
    var uk = await txt("#gUnknownList");
    assert.ok(/Sensors 1, 2 and 3 \(METER SLYX14\) are a type this app doesn't know yet/.test(uk), uk);
    assert.ok(/Sensor 5 \(METER TER12\)/.test(uk), uk);
    await page.click("#gUnknownList button[aria-label*='SLYX14']");
    var lr = await txt("#gLearnRows");
    assert.ok(/ever go above 327\.67\?/.test(lr) && /ever go above 3,276\.7\?/.test(lr) && /ever go above 32,767\?/.test(lr) && !/byte/i.test(lr), lr);
    await page.check("#gLearnRows tr:nth-child(3) .g-learnbig input");   // EC could go higher: 4 bytes
    var names = ["dielectric_permittivity", "temperature_C", "bulk_EC_uS_cm"];
    for (var i = 0; i < 3; i++) { await page.fill("#gLearnRows tr:nth-child(" + (i + 1) + ") input", names[i]); }
    await page.click("#gLearnSave");
    await textMatches("#gFindMsg", "added sensors 1, 2 and 3");
    assert.ok(/\(3 of up to 9\)/.test(await txt("#gCount")));
    assert.ok(!/SLYX14/.test(await txt("#gUnknownList")), "Solyx note gone");
    await page.click("#gFind");
    await textMatches("#gFindMsg", "It is now sensor 4", 90000);
    await page.click("#gSensorsDone");
    await onStep("review");
    await page.fill("#gNodeName", "Clean-01");
    await page.click("#gReviewNext");
    await onStep("send");
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved and checked", 90000);
    await page.click("#gSendBtns button");
    await onStep("test");
    await page.click("#gTestPressed");
    await textMatches("#gTestResult", "The test reading looks right", 30000);
    var t = await txt("#gTestResult");
    assert.ok(/SLYX14_1_dielectric_permittivity1\.19/.test(t) && /SLYX14_3_bulk_EC_uS_cm0/.test(t), t.slice(0, 400));
  });

  await check("practice: a leftover slot makes the test reading too long, and the app says why", async function () {
    await fresh();
    await practiceToSensors(true);
    await page.click("#gSensorsDone");
    await page.fill("#gNodeName", "Practice-02");
    await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "will change", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved", 90000);
    await page.click("#gSendBtns button");
    await onStep("test");
    // Something writes an extra slot after the setup was sent (as leftover slots did on the bench).
    await page.evaluate(function () { var s = window.__sdi12.transport.state; s.COMMAND["9"] = "1D0!,0,0,0"; s.DATACONV["9"] = "1,2+2,2+3,2+4,2"; });
    await page.click("#gTestPressed");
    await textMatches("#gTestResult", "bytes but should be", 30000);
    assert.ok(/The reading is 35 bytes but should be 27/.test(await txt("#gTestResult")), await txt("#gTestResult"));
    assert.ok(/old settings are still on the node/.test(await txt("#gTestResult")));
  });

  await check("console bar is hidden on the Advanced tab (it has its own console)", async function () {
    await fresh();
    assert.ok(await page.isVisible("#gConsole"));
    await page.click("#tabAdvanced");
    assert.ok(await page.isHidden("#gConsole"));
    await page.click("#tabGuided");
    assert.ok(await page.isVisible("#gConsole"));
  });

  await check("practice: Keep these sensors, then send and verify", async function () {
    await fresh();
    await page.click("#gStartPractice");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await page.click("#gSensorsDone");
    await page.fill("#gNodeName", "Check-01");
    await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "will change", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved", 90000);
  });

  await check("check an existing node: verify only, nothing is written unless asked", async function () {
    await fresh({ ble: true });
    await page.click("#gStartCheck");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Continue')");
    await onStep("review");   // check mode also shows Review, with the node's own interval and warm-up
    assert.strictEqual(await page.inputValue("#gInterval"), "20");
    assert.strictEqual(await page.inputValue("#gWarmup"), "5");
    await page.fill("#gWarmup", "");
    await textMatches("#gReviewErrors", "Enter the sensor warm-up in seconds");
    assert.ok(!/12 V warm-up must/.test(await txt("#gReviewErrors")), "plain words, not the technical message");
    await page.fill("#gWarmup", "5");
    await page.fill("#gNodeName", "Check-02");
    await page.click("#gReviewNext");
    await onStep("send");
    await textMatches("#gSendSummary", "don't match this setup", 60000);
    var sent = await page.evaluate(function () { return window.__ble.sent; });
    assert.ok(!/AT\+(COMMAND|DATACONV|CMDEAR|ALLDATAMOD|TDC|DR|ADR)\w*=(?!\?)/.test(sent.replace(/AT\+CFGDEV=[^\r\n]*/g, "")), "no settings written during a check");
    assert.ok(/Send this setup to the node/.test(await txt("#gSendBtns")));
  });

  await check("check node scans 1-9 by default; number 0 only when asked, and a new sensor there is explained", async function () {
    await fresh();
    await page.click("#gStartPractice");
    await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    var l = await page.textContent("#gLog");
    assert.ok(/AT\+CFGDEV=1I!,0/.test(l) && /AT\+CFGDEV=9I!,0/.test(l), "1-9 scanned");
    assert.ok(!/AT\+CFGDEV=0I!,0/.test(l), "0 not scanned by default");
    await page.click("#gCheck0");
    await textMatches("#gCheckResult", "Number 0: a new sensor that hasn't been given a number yet", 60000);
    assert.ok(await page.isHidden("#gCheck0") || !(await page.$("#gCheck0")), "button gone after use");
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
    assert.ok(!/Sensor 0/.test(await txt("#gSensorList")), "number 0 is not put in the setup");
    await page.click("#gFind");
    await textMatches("#gFindMsg", "It is now sensor 4", 90000);
  });

  await check("Bluetooth: nothing is sent before the PIN; Connect stays disabled with no PIN", async function () {
    await fresh({ ble: true });
    await page.click("#gStartSetup");
    await onStep("connect");
    assert.ok(await page.isDisabled("#gConnect"));
    await page.fill("#gPin", "123456");
    await page.evaluate(function () { window.__bleOpts = { node: { requirePin: true } }; });
    await page.click("#gConnect");
    await onStep("check");
    var sent = await page.evaluate(function () { return window.__ble.sent; });
    assert.ok(sent.indexOf("123456\r\nAT+VER=?\r\n") === 0, JSON.stringify(sent.slice(0, 30)));
    assert.ok(/Connected/.test(await txt("#gConn")));
    assert.strictEqual(await page.inputValue("#nodeId"), FAKE_DEVEUI);
  });

  await check("Bluetooth: wrong PIN gives a plain message and stops", async function () {
    await fresh({ ble: true });
    await page.click("#gStartSetup");
    await page.evaluate(function () { window.__bleOpts = { node: { requirePin: true } }; });
    await page.fill("#gPin", "999999");
    await page.click("#gConnect");
    await textMatches("#gAlert", "didn't accept the PIN");
    assert.ok(/Check the 6 characters on the node's label/.test(await txt("#gAlert")));
    assert.strictEqual(await page.evaluate(function () { return window.__ble.sent; }), "999999\r\n");
    assert.ok(!(await page.isHidden("[data-step=connect]")), "stays on Connect");
  });

  await check("Bluetooth: a dropped link shows the plain Reconnect message; Reconnect resumes on the same step", async function () {
    await fresh({ ble: true });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
    await page.evaluate(function () { window.__ble.drop(); });
    await textMatches("#gLink", "stopped responding over Bluetooth");
    assert.ok(/Your progress is kept/.test(await txt("#gLink")));
    assert.strictEqual((await txt("#gConn")).trim(), "Not connected");
    var n = (await page.$$("#gSensorList li")).length;
    await page.click("#gReconnect");
    await textMatches("#gAlert", "Reconnected");
    assert.ok(await page.isHidden("#gLink"), "banner gone");
    assert.strictEqual(await page.evaluate(function () { return window.__ble.requests; }), 1, "reconnected without the Bluetooth list");
    assert.ok(!(await page.isHidden("[data-step=sensors]")), "still on Add sensors");
    assert.strictEqual((await page.$$("#gSensorList li")).length, n, "sensor list kept");
  });

  await check("Bluetooth not available: plain message and the practice option", async function () {
    await fresh();
    await page.evaluate(function () { Object.defineProperty(navigator, "bluetooth", { value: undefined, configurable: true }); });
    await page.click("#gStartSetup");
    assert.ok(await page.isVisible("#gNoBle"));
  });

  await check("one shared state: the Advanced tab shows the guided sensors and connection, and back again", async function () {
    await fresh();
    await practiceToSensors(true);
    await page.click("#tabAdvanced");
    assert.ok(await page.isVisible("#advanced") && await page.isHidden("#guided"));
    assert.ok(/Connected \(fake node\)/.test(await txt("#status")), "Advanced sees the connection");
    assert.strictEqual((await page.$$("#sensorRows tr")).length, 3, "Advanced sees the guided sensors");
    await page.click("#addSensor");   // add one by hand in Advanced
    await page.click("#tabGuided");
    assert.ok(!(await page.isHidden("[data-step=sensors]")), "back on the same step, no rescan");
    assert.strictEqual((await page.$$("#gSensorList li")).length, 4, "guided sees the sensor added in Advanced");
  });

  await check("read-mode suggestion is applied automatically in Review, with Undo", async function () {
    await fresh();
    await practiceToSensors(false);
    await page.click("#tabAdvanced");
    for (var i = 0; i < 9; i++) { await page.click("#addSensor"); }
    await page.click("#tabGuided");
    await page.click("#gSensorsDone");
    await onStep("review");
    assert.ok(/will be read one after another/.test(await txt("#gReviewSuggest")));
    assert.ok(await page.isEnabled("#gReviewNext"));
    await page.click("#gReviewSuggest button:has-text('Undo')");
    assert.ok(/can't hold that many settings/.test(await txt("#gReviewErrors")));
    assert.ok(await page.isDisabled("#gReviewNext"));
    await page.click("#gReviewErrors button");
    assert.ok(await page.isEnabled("#gReviewNext"));
    assert.ok(!/55 bytes/.test(await txt("#gReviewWarn")), "the 55-byte note is not on Review (taken off 2026-12-02)");
  });

  await check("the Advanced tab still passes basic v3 use (push + verify) inside the guided page", async function () {
    await fresh();
    await page.click("#tabAdvanced");
    await page.check("#connFake"); await page.fill("#pin", "123456");
    await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    await page.click("#addSensor");
    await page.click("#btnPush");
    await textMatches("#cfgMsg", "Read back: all 51 match", 60000);
  });

  await check("phone width: no sideways scrolling, and the value-naming table fits its card", async function () {
    await fresh({ width: 390 });
    await practiceToSensors(true);
    var w = await page.evaluate(function () { return document.documentElement.scrollWidth; });
    assert.ok(w <= 390, "page is " + w + " px wide");
    // The value-naming table is the widest part: nothing may stick out of its card.
    await page.click("#gUnknownList button");
    var over = await page.evaluate(function () {
      var card = document.getElementById("gLearn").getBoundingClientRect(), out = [];
      document.querySelectorAll("#gLearn input, #gLearn button").forEach(function (e) { var r = e.getBoundingClientRect(); if (r.right > card.right + 0.5) { out.push((e.id || e.tagName) + " sticks out by " + Math.round(r.right - card.right) + " px"); } });
      return out;
    });
    assert.deepStrictEqual(over, []);
    assert.ok(await page.evaluate(function () { return document.documentElement.scrollWidth; }) <= 390);
  });

  await check("keyboard and labels: every guided input has a label; buttons are at least 44 px tall", async function () {
    await fresh();
    await practiceToSensors(true);
    await page.click("#gSensorsDone");
    await onStep("review");
    var problems = await page.evaluate(function () {
      var out = [];
      document.querySelectorAll("#guided input, #guided select").forEach(function (i) {
        if (i.type === "file" || i.closest("[hidden]")) { return; }
        var ok = i.getAttribute("aria-label") || (i.id && document.querySelector("label[for=" + i.id + "]")) || i.closest("label");
        if (!ok) { out.push("unlabelled " + (i.id || i.outerHTML.slice(0, 60))); }
      });
      document.querySelectorAll("#guided button, .g-tabs button").forEach(function (b) {
        if (b.closest("[hidden]") || !b.offsetParent) { return; }
        if (b.getBoundingClientRect().height < 44) { out.push("short button: " + b.textContent.trim().slice(0, 30)); }
      });
      return out;
    });
    assert.deepStrictEqual(problems, []);
  });

  // ---- Advanced tab, restyled (2026-11-24): same tools, guided look, still one page ----
  async function advancedWithContent(width) {
    await fresh({ width: width });
    await page.click("#tabAdvanced");
    await page.check("#connFake"); await page.check("#fakePin"); await page.fill("#pin", "123456");
    await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    await page.fill("#probeList", "1-5"); await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.click("#useScan");
    await page.fill("#probeList", "5"); await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
  }
  function layoutProblems(minH) {
    return page.evaluate(function (minH) {
      var out = [], vis = function (e) { return e.offsetParent !== null && !e.closest("[hidden]"); };
      var ctrls = Array.prototype.filter.call(document.querySelectorAll("#advanced button, #advanced select, #advanced input[type=text], #advanced input[type=number], #advanced input[type=password]"), vis);
      ctrls.forEach(function (e) { var r = e.getBoundingClientRect(); if (r.height < minH) { out.push("under " + minH + " px: " + (e.id || e.textContent.trim().slice(0, 20) || e.tagName)); } });
      // No two controls in a sensor row may overlap, and none may stick out of the Sensors panel.
      document.querySelectorAll("#sensorRows tr").forEach(function (tr, i) {
        var cs = Array.prototype.filter.call(tr.querySelectorAll("button, select, input"), vis).map(function (e) { return { e: e, r: e.getBoundingClientRect() }; });
        for (var a = 0; a < cs.length; a++) { for (var b = a + 1; b < cs.length; b++) {
          var p = cs[a].r, q = cs[b].r;
          if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) { out.push("row " + (i + 1) + ": " + cs[a].e.tagName + " overlaps " + cs[b].e.tagName + " " + cs[b].e.textContent.trim()); }
        } }
        var sec = document.getElementById("secBus").getBoundingClientRect();
        cs.forEach(function (c) { if (c.r.right > sec.right + 1) { out.push("row " + (i + 1) + ": " + c.e.tagName + " sticks out of the panel"); } });
      });
      if (document.documentElement.scrollWidth > window.innerWidth) { out.push("page scrolls sideways: " + document.documentElement.scrollWidth); }
      return out;
    }, minH || 44);
  }

  await check("Advanced restyle (laptop): 44 px controls, sensor rows on two lines with nothing overlapping, no sideways scroll", async function () {
    await advancedWithContent(1440);
    assert.deepStrictEqual(await layoutProblems(), []);
    assert.ok(await page.evaluate(function () { return getComputedStyle(document.getElementById("sensorRows").parentNode.querySelector("thead")).display === "none"; }), "the old table header is replaced by labels in each row");
    assert.ok(/master \+ \d+ changes/.test(await page.textContent("#secCfg details:not(.adv-sample) summary")), "fold-out headings keep their spaces");
  });

  await check("Advanced restyle (narrowest three-panel width, 1200 px): nothing overlaps or sticks out", async function () {
    await advancedWithContent(1200);
    assert.deepStrictEqual(await layoutProblems(), []);
    assert.strictEqual(await page.evaluate(function () { return getComputedStyle(document.getElementById("grid")).gridTemplateColumns.split(" ").length; }), 3);
  });

  await check("Advanced restyle (1280 px laptop): three panels, sensor rows on two lines: Set stays beside its address, serials fit", async function () {
    await advancedWithContent(1280);
    assert.deepStrictEqual(await layoutProblems(), []);
    assert.strictEqual(await page.evaluate(function () { return getComputedStyle(document.getElementById("grid")).gridTemplateColumns.split(" ").length; }), 3);
    var lines = await page.evaluate(function () {
      var tops = {}; document.querySelectorAll("#sensorRows tr:first-child td > *").forEach(function (e) { tops[Math.round(e.getBoundingClientRect().top / 10)] = 1; });
      return Object.keys(tops).length;
    });
    assert.strictEqual(lines, 2, "each sensor row is two lines");
    var r = await page.evaluate(function () {
      var tr = document.querySelector("#sensorRows tr"), sel = tr.querySelector(".rowAct select"), set = tr.querySelector(".rowAct button"), ser = tr.querySelector("input[placeholder=serial]");
      return { sameLine: Math.abs(sel.getBoundingClientRect().top - set.getBoundingClientRect().top) < 2, serialFits: ser.scrollWidth <= ser.clientWidth };
    });
    assert.ok(r.sameLine, "Set on the same line as its address picker");
    assert.ok(r.serialFits, "the serial is not cut off");
  });

  await check("Advanced Console panel grouped (option A): Common commands, Type a command, Log; labels plain; log fills the rest", async function () {
    await fresh();
    await page.click("#tabAdvanced");
    var r = await page.evaluate(function () {
      var sec = document.getElementById("secConsole"), lab = function (id) { return document.getElementById(id).closest("label").textContent.trim(); };
      return { heads: Array.prototype.map.call(sec.querySelectorAll("h3.adv-sub"), function (h) { return h.textContent; }),
               sensor: lab("cmdAddr"), wait: lab("consoleTimeout"), edit: document.getElementById("advCmdEdit").textContent,
               save: document.getElementById("cmdSaveCustom").textContent, logLast: sec.lastElementChild.id,
               sameRow: document.getElementById("cmdAddr").closest(".row") === document.getElementById("advCmd").closest(".row") };
    });
    assert.deepStrictEqual(r.heads, ["Common commands", "Type a command", "Log"]);
    assert.ok(/^Sensor/.test(r.sensor) && r.sameRow, "Sensor beside the Command list");
    assert.ok(/^Wait \(s\)/.test(r.wait), r.wait);
    assert.strictEqual(r.edit, "Edit first");
    assert.strictEqual(r.save, "Add to the Command list");
    assert.strictEqual(r.logLast, "log");
    assert.deepStrictEqual(await layoutProblems(), []);
  });

  await check("Advanced Config panel grouped (option B): Settings, Node, Result, Files and paperwork; Sensor models under Sensors; sample uplink folded", async function () {
    await fresh();
    await page.click("#tabAdvanced");
    var r = await page.evaluate(function () {
      var cfg = document.getElementById("secCfg");
      return { heads: Array.prototype.map.call(cfg.querySelectorAll("h3.adv-sub"), function (h) { return h.textContent; }),
               modelsInBus: !!document.querySelector("#secBus #modelsBox"), modelsInCfg: !!cfg.querySelector("#modelsBox"),
               sampleFolded: !!cfg.querySelector("details.adv-sample #sampleHex"),
               labels: ["tdcMin", "warmup", "nodeName", "nodeId", "site"].map(function (id) { return document.getElementById(id).closest("label").textContent.trim(); }),
               files: Array.prototype.map.call(cfg.querySelectorAll(".adv-files button"), function (b) { return { id: b.id, text: b.textContent, vis: b.offsetParent !== null }; }) };
    });
    assert.deepStrictEqual(r.heads, ["Settings", "Node", "Result", "Files and paperwork"]);
    assert.ok(r.modelsInBus && !r.modelsInCfg, "Sensor models moved to the Sensors panel");
    assert.ok(r.sampleFolded, "sample uplink in its own fold-out");
    assert.deepStrictEqual(r.labels, ["Interval (min)", "Warm-up (ms)", "Node name", "DevEUI", "Site"]);
    assert.deepStrictEqual(r.files.filter(function (x) { return x.vis; }).map(function (x) { return x.id || x.text; }), ["loadProfileBtn", "advExport"]);
    assert.deepStrictEqual(r.files.filter(function (x) { return x.vis; }).map(function (x) { return x.text; }), ["Load setup file", "Export ▾"]);
    // The Export menu (2026-12-07): opens with a click or the arrow key, lists every file, Escape closes it back on the button.
    await page.click("#advExport");
    assert.deepStrictEqual(await page.$$eval("#advExportMenu [role=menuitem]", function (b) { return b.map(function (x) { return x.textContent; }); }),
      ["Setup file", "Spreadsheet (CSV)", "Printable sheet", "Decoder (.js)", "Copy decoder"]);
    assert.strictEqual(await page.evaluate(function () { return document.activeElement.textContent; }), "Setup file");
    await page.keyboard.press("ArrowDown");
    assert.strictEqual(await page.evaluate(function () { return document.activeElement.textContent; }), "Spreadsheet (CSV)");
    assert.deepStrictEqual(await layoutProblems(), [], "open menu overlaps nothing it shouldn't");
    await page.keyboard.press("Escape");
    assert.ok(await page.isHidden("#advExportMenu"));
    assert.strictEqual(await page.evaluate(function () { return document.activeElement.id; }), "advExport");
    await page.click("#addSensor");   // something to export
    var p = page.waitForEvent("download"); await page.click("#advExport"); await page.click("#advExportMenu [data-for=exportCsv]");
    assert.ok(/\.csv$/.test((await p).suggestedFilename()));
    // Sensor model buttons always visible under the fold-out; Add sensor by hand kept, smaller and plainer.
    var m = await page.evaluate(function () {
      var box = document.getElementById("modelsBox"), btns = document.getElementById("modelBtns");
      return { after: box.nextElementSibling === btns && !box.open, names: Array.prototype.map.call(btns.querySelectorAll("button"), function (b) { return b.textContent; }),
               add: document.getElementById("addSensor").textContent };
    });
    assert.ok(m.after, "model buttons sit under the closed fold-out");
    assert.deepStrictEqual(m.names, ["Add sensor model", "Import sensor models", "Save sensor models"]);
    assert.strictEqual(m.add, "Add sensor without scanning");
    assert.deepStrictEqual(await layoutProblems(), []);
  });

  for (const w of [1280, 390]) {
    await check("Advanced Sensor models (" + w + " px): each model a block: name on one line, buttons on one line, nothing overlapping", async function () {
      await fresh({ width: w });
      await page.click("#tabAdvanced");
      await page.evaluate(function () { document.getElementById("modelsBox").open = true; });
      var r = await page.evaluate(function () {
        var out = [], tr = document.querySelector("#modelRows tr"), tds = tr.children;
        if (getComputedStyle(document.getElementById("modelRows").parentNode.querySelector("thead")).display !== "none") { out.push("header shown"); }
        var name = tds[1], lh = parseFloat(getComputedStyle(name).lineHeight) || 20;
        if (name.getBoundingClientRect().height > lh * 1.5) { out.push("model name wraps: " + name.textContent); }
        var btns = Array.prototype.slice.call(tds[4].querySelectorAll("button"));
        btns.forEach(function (b) { if (b.getBoundingClientRect().height > 50) { out.push("button text wraps: " + b.textContent); } });
        var boxes = [tds[0], tds[1], tds[2], tds[3]].concat(btns).map(function (e) { return e.getBoundingClientRect(); });
        for (var a = 0; a < boxes.length; a++) { for (var c = a + 1; c < boxes.length; c++) {
          var p = boxes[a], q = boxes[c];
          if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) { out.push("overlap " + a + "/" + c); }
        } }
        if (!btns.some(function (b) { return /Edit/.test(b.textContent); }) || btns.some(function (b) { return /Copy/.test(b.textContent); })) { out.push("buttons: " + btns.map(function (b) { return b.textContent; })); }
        if (document.documentElement.scrollWidth > window.innerWidth) { out.push("page scrolls sideways"); }
        return out;
      });
      assert.deepStrictEqual(r, []);
    });
  }

  async function fitsScreen(w, h) {
    await fresh({ width: w });
    await page.setViewportSize({ width: w, height: h });
    await page.click("#tabAdvanced");
    await page.check("#connFake"); await page.fill("#pin", "123456"); await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    await page.fill("#probeList", "1-3"); await page.click("#btnScan");
    await textMatches("#scanMsg", "answered", 60000);
    await page.click("#useScan");
    return page.evaluate(function () {
      return { pageH: document.documentElement.scrollHeight, viewH: window.innerHeight, jump: getComputedStyle(document.querySelector(".adv-jump")).display,
               panels: ["secBus", "secCfg", "secConsole"].map(function (id) { var e = document.getElementById(id), r = e.getBoundingClientRect(); return { id: id, bottom: r.bottom, scrolls: getComputedStyle(e).overflowY }; }) };
    });
  }

  await check("Advanced fits the screen from 1200 px (A + B): no page scroll at 1280x800 and 1920x1080; panels scroll inside; jump links hidden", async function () {
    for (var sz of [[1280, 800], [1920, 1080]]) {
      var r = await fitsScreen(sz[0], sz[1]);
      assert.ok(r.pageH <= r.viewH, sz.join("x") + ": page is " + r.pageH + " px for a " + r.viewH + " px window");
      r.panels.forEach(function (p) { assert.ok(p.bottom <= r.viewH + 1, sz.join("x") + " " + p.id + " ends at " + Math.round(p.bottom)); assert.strictEqual(p.scrolls, "auto"); });
      assert.strictEqual(r.jump, "none");
      // Short screens (< 900 px tall) use 36 px controls in the fitted layout; taller ones keep 44 px.
      assert.deepStrictEqual(await layoutProblems(sz[1] < 900 ? 36 : 44), []);
      // More room (2026-12-02): slim one-row header, one-line connection bar, Push + verify pinned in view, status tooltip.
      var room = await page.evaluate(function () {
        var push = document.getElementById("btnPush").getBoundingClientRect(), cfg = document.getElementById("secCfg").getBoundingClientRect();
        return { gridTop: document.getElementById("grid").getBoundingClientRect().top, pushVisible: push.top >= cfg.top && push.bottom <= cfg.bottom + 1,
                 cfgScrolls: document.getElementById("secCfg").scrollHeight > document.getElementById("secCfg").clientHeight,
                 title: document.getElementById("status").title };
      });
      assert.ok(room.gridTop <= 135, sz.join("x") + ": panels start at " + room.gridTop + " px");
      assert.ok(room.pushVisible, sz.join("x") + ": Push + verify is in view without scrolling the Config panel");
      assert.ok(/FW v1\.3\.2/.test(room.title), "the shortened status keeps its full text as a tooltip");
      var small = await page.evaluate(function () { return Math.round(document.getElementById("btnVerify").getBoundingClientRect().height); });
      assert.strictEqual(small, sz[1] < 900 ? 36 : 44, sz.join("x") + " button height");
    }
    // Controls inside a panel that has to scroll can still be reached (Playwright scrolls the panel, as a user would).
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click("#btnVerify");
    await textMatches("#cfgMsg", "settings", 60000);
  });

  await check("Advanced restyle (phone): one column, same checks", async function () {
    await advancedWithContent(390);
    assert.deepStrictEqual(await layoutProblems(), []);
    var cols = await page.evaluate(function () { return getComputedStyle(document.getElementById("grid")).gridTemplateColumns.split(" ").length; });
    assert.strictEqual(cols, 1);
  });

  await check("Advanced restyle: jump links scroll within the one page; Sensor models opens its fold-out (below 1200 px)", async function () {
    await fresh({ width: 1000 });
    await page.click("#tabAdvanced");
    await page.click(".adv-jump a[href='#secConsole']");
    var y = await page.evaluate(function () { return document.getElementById("secConsole").getBoundingClientRect().top; });
    assert.ok(y >= 0 && y < 200, "console scrolled into view (top " + Math.round(y) + ")");
    assert.ok(!(await page.evaluate(function () { return document.getElementById("modelsBox").open; })));
    await page.click(".adv-jump a[href='#modelsBox']");
    assert.ok(await page.evaluate(function () { return document.getElementById("modelsBox").open; }), "models opened");
    assert.ok(await page.isVisible("#secBus") && await page.isVisible("#secCfg") && await page.isVisible("#secConsole"), "all sections stay on the page");
  });

  // ---- Branding (ECU Water Resources Center) and AA contrast ----
  function contrastProblems() {
    return page.evaluate(function () {
      function rgb(c) { var m = c.match(/[\d.]+/g).map(Number); return m; }
      function lum(c) { var v = rgb(c).slice(0, 3).map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
      function bgOf(e) { while (e) { var b = getComputedStyle(e).backgroundColor; if (rgb(b).length < 4 || rgb(b)[3] > 0) { return b; } e = e.parentElement; } return "rgb(255,255,255)"; }
      var out = [];
      ["#gStartSetup b", ".g-app", "#gConn", "#tabGuided", "#tabAdvanced", "#gStartAdvanced", ".g-lead", ".g-choice span", "#gConnect", "[data-back]"].forEach(function (sel) {
        var e = document.querySelector("#guided " + sel) || document.querySelector(sel);
        if (!e || !e.offsetParent) { return; }
        var a = lum(getComputedStyle(e).color), b = lum(bgOf(e)), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (r < 4.5) { out.push(sel + " contrast " + r.toFixed(2)); }
      });
      return out;
    });
  }

  await check("branding: ECU Water Resources Center logo loads with alt text; header and focus colours meet AA (light and dark)", async function () {
    await fresh();
    var logo = await page.evaluate(function () { var i = document.querySelector(".g-logo"); return { alt: i.alt, w: i.naturalWidth, src: i.src.slice(0, 22) }; });
    assert.strictEqual(logo.alt, "ECU Water Resources Center");
    assert.ok(logo.w > 0 && logo.src === "data:image/png;base64,", "logo embedded and loaded");
    await page.click("#gStartSetup");
    assert.deepStrictEqual(await contrastProblems(), []);
    assert.ok(!/252, 197, 18/.test(await page.evaluate(function () { return getComputedStyle(document.querySelector("#gConnect")).outlineColor; })), "focus outline is not gold");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.click("[data-step=connect] [data-back]");
    await page.click("#gStartSetup");
    assert.deepStrictEqual(await contrastProblems(), [], "dark mode");
    assert.strictEqual(await page.evaluate(function () { return getComputedStyle(document.querySelector(".g-header")).backgroundColor; }), "rgb(81, 33, 120)", "header stays ECU purple for the white logo (its cut-out letters show the purple)");
    await page.emulateMedia({ colorScheme: "light" });
  });

  // ---- Debugging round 2026-12-01 (bench logs) ----
  async function bleToSensors(opts) {
    await fresh({ ble: true });
    if (opts) { await page.evaluate(function (o) { window.__bleOpts = o; }, opts); }
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
  }

  await check("Send after a factory reset (bench 2026-12-08): sub-band 0 is found, fixed with a restart the app expects, the app waits for the join, then all 51 settings check out; a node that never joins is explained and logged as not saved", async function () {
    await bleToSensors({ node: { che: "0", joinMs: 300 } });
    await page.evaluate(function () { window.__testRetryMs = 100; });
    await page.click("#gSensorsDone");
    await page.fill("#gNodeName", "Bench-01");
    await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "sub-band\\) is 0, but our network uses 2", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved and checked", 90000);
    var l = await page.textContent("#gLog");
    assert.ok(/> AT\+CHE=2/.test(l) && /> ATZ/.test(l) && /Node restarted and reconnected/.test(l), "sub-band set, node restarted and reconnected");
    assert.ok(await page.isHidden("#gLink"), "no lost-link banner for the expected restart");
    assert.strictEqual(await page.evaluate(function () { return window.__ble.node.state.DR; }), "3");
    // Now a node that doesn't join: the result says why, and the log line says the settings didn't save.
    await page.evaluate(function () { window.__testJoinMs = 300; var n = window.__ble.node; n.joined = false; clearTimeout(n.joinTimer); });
    await page.click("[data-step=send] [data-back]"); await onStep("review"); await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "isn't on the network yet", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "hasn't joined the network, so its data rate reads 0", 90000);
    assert.ok(/sent config \w+ \(1 of 51 settings didn't save\)/.test(await page.textContent("#gLog")), "log line says it didn't save");
  });

  await check("Test reading on a real node: note the last record first, the button press drops the link, the app waits while the node is busy, reconnects by itself and finds the new reading", async function () {
    // Like the bench (2026-12-01): busy for a while after the press (PIN unanswered, AT_BUSY_ERROR), records printed
    // with dates without zeros and broken every 256 characters. The wait before reconnecting is shortened so the
    // reconnect lands while the node is still busy.
    await bleToSensors({ node: { busyAfterPress: 6000 } });
    await page.evaluate(function () { window.__testSettleMs = 1000; });
    await page.click("#gSensorsDone");
    await page.fill("#gNodeName", "Bench-01");
    await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "will change", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved", 90000);
    await page.click("#gSendBtns button");
    await onStep("test");
    // Entering the step notes the last stored record before the press (no Get ready click).
    await textMatches("#gTestResult", "Now press the node's button", 30000);
    await page.evaluate(function () { window.__ble.pressButton(); });   // stores a reading and drops Bluetooth, like the real node
    await textMatches("#gTestResult", "The test reading looks right", 60000);
    assert.ok(/AT_BUSY_ERROR/.test(await page.textContent("#gLog")), "the busy node was met and waited out");
    assert.strictEqual(await page.evaluate(function () { return window.__ble.requests; }), 1, "no Bluetooth list after the press");
    assert.ok(await page.isHidden("#gLink"), "the expected drop is not shown as an error");
  });

  await check("Test reading: if the quick reconnect fails, the Reconnect banner takes over and the check carries on after it", async function () {
    await bleToSensors();
    await page.click("#gSensorsDone");
    await page.fill("#gNodeName", "Bench-02");
    await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "will change", 60000);
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved", 90000);
    await page.click("#gSendBtns button");
    await page.evaluate(function () { window.__testSettleMs = 1000; });
    await textMatches("#gTestResult", "Now press the node's button", 30000);
    await page.evaluate(function () { window.__testRetryMs = 100; window.__bleOpts = { btOff: true }; window.__ble.pressButton(); });
    await textMatches("#gLink", "couldn't reconnect by itself", 60000);
    await page.evaluate(function () { window.__bleOpts = {}; });
    await page.click("#gReconnect");
    await textMatches("#gTestResult", "The test reading looks right", 60000);
  });

  // ---- Set up from a file, automatically (2026-12-07, option 1A) ----
  function autoFile(extra) {
    var mk = function (a, mode, serial) { return { address: a, model: "solyx14", mode: mode, serial: serial, ttt: 1, values: 3 }; };
    var j = { tdcMinutes: 20, warmupMs: 5000, nodeName: "Template-01", site: "Creek",
              sensors: [mk(1, "concurrent", "OLD1"), mk(2, "concurrent", "OLD2"), mk(3, "sequential", "OLD3")].concat(extra || []),
              models: JSON.parse(require("./test-seed.js")) };
    var p = path.join(require("os").tmpdir(), "sdi12-auto-test.json"); fs.writeFileSync(p, JSON.stringify(j)); return p;
  }
  async function autoStart(file) {
    await fresh({ ble: true });
    await page.evaluate(function () { var s = new FakeNode({}).sensors; delete s[5]; window.__bleOpts = { node: { sensors: s } }; window.__testSettleMs = 1000; });
    assert.ok(await page.isHidden("#gStartAuto"), "only offered with a saved setup file");
    await page.setInputFiles("#gLoad", file);
    await page.click("#gStartAuto");
    await onStep("connect");
    assert.strictEqual(await page.inputValue("#gAutoName"), "Template-01", "the file's node name, to change");
    await page.fill("#gPin", "123456");
    await page.fill("#gAutoName", "");
    assert.ok(await page.isDisabled("#gConnect"), "a name is needed");
    await page.fill("#gAutoName", "Creek-07");
  }

  await check("Set up from a file, automatically: after Connect the app checks, sends and starts the test reading by itself; serials come from the sensors found", async function () {
    await autoStart(autoFile());
    await page.click("#gConnect");
    // No clicks from here until the button press for the test reading.
    await textMatches("#gTestResult", "Now press the node's button", 120000);
    assert.ok(/All settings saved and checked/.test(await txt("#gAutoBar")), await txt("#gAutoBar"));
    var p = await page.evaluate(function () { return window.__sdi12.profile.sensors.map(function (s) { return s.serial; }); });
    assert.deepStrictEqual(p, ["SX14000000530", "SX14000000367", "SX14000000536"]);
    assert.strictEqual(await page.inputValue("#nodeName"), "Creek-07");
    await page.evaluate(function () { window.__ble.pressButton(); });
    await onStep("paperwork", 60000);
    assert.ok(/Done: the node is set up/.test(await txt("#gAutoBar")));
    assert.ok(/node Creek-07/.test(await txt("#gPaperLead")));
  });

  await check("Set up from a file, automatically: a sensor in the file that isn't on the node pauses the run on Check node, which then works as usual", async function () {
    await autoStart(autoFile([{ address: 4, model: "solyx14", mode: "concurrent", serial: "OLD4", ttt: 1, values: 3 }]));
    await page.click("#gConnect");
    await textMatches("#gAutoBar", "paused", 120000);
    assert.ok(/don't match the file/.test(await txt("#gAutoBar")));
    assert.ok(/Sensor 4 \(METER Solyx 14\) is in the saved setup but didn't answer/.test(await txt("#gCheckResult")), await txt("#gCheckResult"));
    await page.click("#gCheckBtns button:has-text('Use the sensors found instead')");
    await onStep("sensors");
  });

  await check("bench 2026-12-02: after connecting again through the list and reconnecting, every line arrives once (no second listener)", async function () {
    await bleToSensors({ sameDevice: true });
    await page.evaluate(function () { window.__ble.drop(); });
    await textMatches("#gLink", "Reconnect");
    await page.click("#gReconnectPick");   // the Bluetooth list: a new session on the same device object
    await until(function () { return document.getElementById("gLink").hidden; }, null, 30000);
    await page.evaluate(function () { window.__ble.drop(); });
    await textMatches("#gLink", "Reconnect");
    var closes = (await txt("#gLog")).split("Bluetooth connection closed.").length - 1;
    assert.strictEqual(closes, 2, "each drop logged once");
    await page.click("#gReconnect");       // no list
    await until(function () { return document.getElementById("gLink").hidden; }, null, 30000);
    var before = (await txt("#gLog")).length;
    await page.evaluate(function () { return window.__sdi12.client.command("AT+VER=?"); });
    var after = (await txt("#gLog")).slice(before);
    assert.strictEqual(after.split("< US915").length - 1, 1, after);
  });

  await check("bench 2026-12-02: Reconnect pressed while already connected does nothing (no second listener)", async function () {
    await bleToSensors({ sameDevice: true });
    await page.evaluate(function () { window.__ble.drop(); });
    await textMatches("#gLink", "Reconnect");
    await page.click("#gReconnect");
    await until(function () { return document.getElementById("gLink").hidden; }, null, 30000);
    var r = await page.evaluate(function () { return window.__sdi12.reconnect().then(function (x) { return x.ok; }); });   // as a stale banner's button would
    assert.strictEqual(r, true);
    var before = (await txt("#gLog")).length;
    await page.evaluate(function () { return window.__sdi12.client.command("AT+VER=?"); });
    var after = (await txt("#gLog")).slice(before);
    assert.strictEqual(after.split("< US915").length - 1, 1, after);
    assert.ok(!/Reconnecting to/.test(after));
  });

  await check("bench 2026-12-02: Connect right after a button press retries when the node's Bluetooth is still restarting", async function () {
    await bleToSensors({ failConnects: 1 });
    assert.ok(/trying again in 3 s/.test(await txt("#gLog")));
  });

  await check("bench 2026-12-02: a check that stopped with an error offers Check again, and Back then Continue runs it again", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { muteOn: "AT+12VT=?" }; });   // that command gets no reply
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await onStep("check");
    await textMatches("#gCheckBtns", "Check again", 90000);   // stopped with an error: Check again is offered
    await page.click("[data-step=check] [data-back]");
    await onStep("connect");
    assert.strictEqual((await txt("#gConnectKeep")).trim(), "Continue with connected node");
    await page.click("#gConnectKeep");
    await onStep("check");
    await until(function () { return /Keep these sensors/.test(document.getElementById("gCheckBtns").textContent); }, null, 120000);
    assert.ok(/Keep these sensors/.test(await txt("#gCheckBtns")), "the check ran again to the end");
  });

  await check("Set up another node closes the link on purpose: no 'connection lost' banner", async function () {
    await fresh({ ble: true });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.evaluate(function () { document.getElementById("gAnother").click(); });
    await until(function () { return /Bluetooth connection closed/.test(document.getElementById("gLog").textContent); }, null, 10000);
    await page.waitForTimeout(500);
    assert.ok(await page.isHidden("#gLink"), "no banner after a planned disconnect");
  });

  await check("a write the node never acknowledges drops the link with the Reconnect banner (no 'GATT operation already in progress')", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { hangOn: "AT+ALLDATAMOD=?" }; });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await textMatches("#gLink", "stopped responding over Bluetooth", 30000);
    var l = await page.textContent("#gLog");
    assert.ok(/stopped acknowledging Bluetooth writes/.test(l));
    assert.ok(!/already in progress/.test(l));
    assert.ok(await page.evaluate(function () { return window.__ble.maxInflight; }) <= 1, "writes never overlap");
  });

  await check("a drop in the middle of Check node: after Reconnect the check runs again by itself", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { dropOn: "AT+CFGDEV=3I!" }; });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await textMatches("#gLink", "stopped responding", 60000);
    await page.evaluate(function () { window.__bleOpts = {}; });
    await page.click("#gReconnect");
    await until(function () { return /sensors? found/.test(document.getElementById("gCheckResult").textContent); }, null, 90000);
  });

  await check("a drop while Find sensor is giving a sensor its number: after Reconnect the app finds where it ended up", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { node: { newSensorAt0: true } }; });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await page.evaluate(function () { window.__bleOpts = { node: { newSensorAt0: true }, dropOn: "A4!" }; });   // drops right after the address change is sent
    await page.click("#gFind");
    await textMatches("#gLink", "stopped responding", 60000);
    await page.evaluate(function () { window.__bleOpts = {}; });
    await page.click("#gReconnect");
    await textMatches("#gFindMsg", "It is now sensor 4", 90000);
  });

  await check("Back goes to the previous step and keeps its results (no rescan); Check again rescans", async function () {
    await fresh();
    await page.click("#gStartPractice"); await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these sensors')");
    await onStep("sensors");
    var before = (await page.textContent("#gLog")).length;
    await page.click("[data-step=sensors] [data-back]");
    await onStep("check");
    assert.ok(/4 sensors found/.test(await txt("#gCheckResult")), "results kept");
    assert.strictEqual((await page.textContent("#gLog")).length, before, "nothing sent to the node");
    await page.click("#gCheckAgain");
    await until(function () { return /Looking for a sensor/.test(document.getElementById("gCheckNow").textContent); }, null, 30000);
  });

  await check("already connected (e.g. in Advanced): Set up a node skips the Connect step", async function () {
    await fresh();
    await page.click("#tabAdvanced");
    await page.check("#connFake"); await page.fill("#pin", "123456"); await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    await page.click("#tabGuided");
    await page.click("#gStartPractice");
    await onStep("check");
    assert.ok(/already connected to/.test(await txt("#gAlert")));
    await page.click("[data-step=check] [data-back]");
    await onStep("connect");
    assert.ok(await page.isVisible("#gConnectKeep"), "Continue with this node offered");
  });

  await check("a link problem while on the Advanced tab shows the Reconnect banner there too", async function () {
    await fresh({ ble: true });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#tabAdvanced");
    await page.evaluate(function () { window.__ble.drop(); });
    await until(function () { var b = document.getElementById("gLink"); return !b.hidden && b.offsetParent !== null; });
    await page.click("#gReconnect");
    await until(function () { return /Connected \(BLE\)/.test(document.getElementById("status").textContent); }, null, 30000);
  });

  await check("plain wording: unknown errors suggest reloading or reconnecting in Advanced; 'connection attempt failed' means Bluetooth is off", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { btOff: true }; });
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await textMatches("#gAlert", "The node's Bluetooth is off");
    var src = fs.readFileSync(path.join(__dirname, "src", "ui-guided.js"), "utf8");
    assert.ok(/try reloading the page or reconnecting in the Advanced tab/.test(src));
    assert.ok(!/send its text to the lab/.test(src));
  });

  await check("keep-alive: sent after 20 s without node traffic; the app's own messages don't reset the timer", async function () {
    await fresh({ ble: true });
    await page.clock.install();
    await page.reload();
    await page.click("#tabAdvanced");
    await page.check("#connBle"); await page.fill("#pin", "123456"); await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    var count = function () { return page.evaluate(function () { return (window.__ble.sent.match(/AT\+VER=\?/g) || []).length; }); };
    var n0 = await count();
    await page.clock.runFor(15000);
    assert.strictEqual(await count(), n0, "nothing sent after 15 s");
    await page.evaluate(function () { window.__sdi12.log("i", "an app message, not node traffic"); });
    await page.clock.runFor(7000);
    assert.strictEqual(await count(), n0 + 1, "one keep-alive about 20 s after the last node traffic");
  });

  await check("after choosing practice, a real node connected in Advanced is treated as real: keep-alive runs, no '(practice node)' label (bench 2026-12-02)", async function () {
    await fresh({ ble: true });
    await page.clock.install();
    await page.reload();
    await page.click("#gStartPractice");   // practice chosen, but never connected
    await page.click("#tabAdvanced");
    await page.check("#connBle"); await page.fill("#pin", "123456"); await page.click("#connect");
    await until(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); });
    assert.ok(!/practice/.test(await txt("#gConn")), "pill: " + await txt("#gConn"));
    var count = function () { return page.evaluate(function () { return (window.__ble.sent.match(/AT\+VER=\?/g) || []).length; }); };
    var n0 = await count();
    await page.clock.runFor(22000);
    assert.strictEqual(await count(), n0 + 1, "keep-alive sent");
  });

  await check("Check node: a sensor number that gets no answer in time is reported, not counted as empty (bench 2026-12-02)", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { muteOn: "AT+CFGDEV=2I!" }; });   // that identify gets no reply
    await page.click("#gStartSetup");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 1; }, null, 120000);
    assert.ok(/Number 2 got no answer in time/.test(await txt("#gCheckUnclear")), await txt("#gCheckResult"));
    assert.ok(!/Sensor 2:/.test(await txt("#gCheckResult")), "sensor 2 not listed as found");
  });

  await check("Quick mode has an i button with a short explanation (hover, focus or tap)", async function () {
    await fresh();
    await page.click("#tabAdvanced");
    assert.ok(await page.isHidden("#quickTip"));
    await page.click("#quickInfo");
    assert.ok(await page.isVisible("#quickTip"));
    assert.ok(/skips some checks/.test(await txt("#quickTip")));
    assert.strictEqual(await page.getAttribute("#quickInfo", "aria-label"), "What is quick mode?");
  });

  await check("console is a side panel on wide screens: opening it does not cover the step", async function () {
    await fresh({ width: 1280 });
    await page.click("#gStartPractice");
    await page.click("#gConsole summary");
    var r = await page.evaluate(function () {
      var c = document.getElementById("gConsole").getBoundingClientRect(), m = document.querySelector("#guided [data-step=connect]").getBoundingClientRect();
      return { consoleLeft: c.left, cardRight: m.right, consoleW: c.width };
    });
    assert.ok(r.consoleW > 300, "panel opened (" + Math.round(r.consoleW) + " px)");
    assert.ok(r.cardRight <= r.consoleLeft + 1, "the step card is not covered");
  });

  // ---- Fixes of 2026-12-22 ----
  var SEED_MODELS = JSON.parse(require("./test-seed.js"));
  function setupFile(o) {
    var p = path.join(require("os").tmpdir(), "sdi12-fix-test.json");
    fs.writeFileSync(p, JSON.stringify(Object.assign({ tdcMinutes: 20, warmupMs: 5000, nodeName: "N1", models: SEED_MODELS }, o))); return p;
  }
  function solyx(addrs) { return addrs.map(function (a) { return { address: a, model: "solyx14", mode: "concurrent", ttt: 1, values: 3 }; }); }
  // Answer the next questions of the page with Cancel, and keep what was asked.
  function cancelAll() { return page.evaluate(function () { window.__asked = []; window.confirm = function (m) { window.__asked.push(m); return false; }; }); }
  async function connectReal(startBtn) {
    await page.click(startBtn || "#gStartSetup");
    await onStep("connect");
    await page.fill("#gPin", "123456");
    await page.click("#gConnect");
    await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
  }

  await check("fix: the node ID follows the connected node, and the same node keeps an ID typed by hand", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { name: "NODE-ONE" }; });
    await connectReal();
    assert.strictEqual(await page.inputValue("#nodeId"), "NODE-ONE");
    await page.evaluate(function () { document.getElementById("nodeId").value = "TYPED"; });
    await page.click("[data-step=check] [data-back]");
    await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    assert.strictEqual(await page.inputValue("#nodeId"), "TYPED", "same node");
    await page.click("[data-step=check] [data-back]");
    await page.evaluate(function () { window.__bleOpts = { name: "NODE-TWO" }; });
    await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    assert.strictEqual(await page.inputValue("#nodeId"), "NODE-TWO");
    assert.strictEqual(await page.inputValue("#gNodeId"), "NODE-TWO");
  });

  await check("fix: skipping the test reading in the automatic setup doesn't say it looks right", async function () {
    await autoStart(autoFile());
    await page.click("#gConnect");
    await onStep("test", 120000);
    await page.click("#gTestSkip");
    await onStep("paperwork");
    var bar = await txt("#gAutoBar");
    assert.ok(/test reading was skipped/.test(bar) && !/Done|looks right/.test(bar), bar);
  });

  await check("fix: a payload over 55 bytes passes the test reading although the node stores only the first 55", async function () {
    await fresh();
    await page.click("#gStartPractice"); await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.evaluate(function () { var n = window.__sdi12.transport; for (var a = 1; a <= 7; a++) { n.sensors[a] = { id: a + "14METER   SLYX14100SX" + a, c: { ttt: 1, n: 4 }, m: { ttt: 1, n: 3 }, data: "+1.19+20.5+16" }; } });
    await page.click("#gCheckAgain"); await page.waitForTimeout(200);
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these')"); await onStep("sensors");
    await page.click("#gSensorsDone"); await page.fill("#gNodeName", "x"); await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "will change|already", 60000);
    await page.click("#gSendGo"); await textMatches("#gSendResult", "saved and checked", 90000);
    await page.click("#gSendBtns button"); await onStep("test");
    await page.click("#gTestPressed"); await textMatches("#gTestResult", "55 bytes|55 of", 30000);
    assert.ok(/looks right: 55 bytes/.test(await txt("#gTestResult")), await txt("#gTestResult"));
    var t = await txt("#gTestResult");
    assert.ok(/keeps only the first 55 of 59 bytes/.test(t) && !/no reading/.test(t), t);
  });

  await check("fix: a saved setup that expects another type than the one on the wire says so", async function () {
    await fresh();
    await page.setInputFiles("#gLoad", setupFile({ sensors: solyx([1, 2, 3, 5]) }));
    await page.click("#gStartPractice"); await page.click("#gConnect"); await onStep("check");
    await textMatches("#gCheckResult", "Sensor 5 is a METER TER12; the saved setup has a METER Solyx 14", 90000);
  });

  await check("fix: a setup file with a different version of a known type asks first; Cancel keeps yours, a broken type is refused", async function () {
    await fresh();
    await cancelAll();
    var m = JSON.parse(JSON.stringify(SEED_MODELS)); m.solyx14.fields[0].name = "other_name";
    await page.setInputFiles("#loadProfile", setupFile({ models: m, sensors: solyx([1]) }));
    await until(function () { return window.__asked.length === 1; });
    var has = function () { return page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.models")).solyx14.fields[0].name + "/" + CATALOG.solyx14.fields[0].name; }); };
    assert.ok(!/other_name/.test(await has()), "kept");
    assert.strictEqual(await page.evaluate(function () { return window.__sdi12.profile.sensors.length; }), 1, "the setup itself is loaded");
    await page.setInputFiles("#loadProfile", setupFile({ sensors: solyx([1, 2]) }));
    await until(function () { return window.__sdi12.profile.sensors.length === 2; });
    assert.strictEqual(await page.evaluate(function () { return window.__asked.length; }), 1, "the same type doesn't ask");
    await page.evaluate(function () { window.confirm = function () { return true; }; });
    await page.setInputFiles("#loadProfile", setupFile({ models: m, sensors: solyx([1]) }));
    await until(function () { return CATALOG.solyx14.fields[0].name === "other_name"; });
    m.solyx14.fields[0].bytes = "2";
    await page.setInputFiles("#gLoad", setupFile({ models: m, sensors: solyx([1]) }));
    await page.click("#gStartPractice");
    await textMatches("#gAlert", "1-4 bytes");
  });

  await check("fix: a guided action waits for what is still running in Advanced (no two jobs at once)", async function () {
    await practiceStart();
    await page.click("#tabAdvanced"); await page.click("#btnScan"); await page.click("#tabGuided");
    await page.evaluate(function () { document.getElementById("gFind").disabled = false; document.getElementById("gFind").click(); });
    await textMatches("#gAlert", "Waiting for what you started in the Advanced tab");
    await textMatches("#gFindMsg", "It is now sensor", 90000);
    var sent = (await txt("#gLog")).split("\n").filter(function (l) { return / > AT\+CFGDEV=/.test(l); });
    var move = sent.findIndex(function (l) { return /=0A/.test(l); }), find = sent.map(function (l) { return /=0I!/.test(l); }).lastIndexOf(true, move);
    assert.ok(move > 0 && find >= 0 && sent.slice(move + 1).length <= 3, "nothing from the scan after the number change: " + sent.slice(find).join(" ; "));
  });
  async function practiceStart() {
    await fresh();
    await page.click("#gStartPractice"); await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these')"); await onStep("sensors");
  }

  await check("fix: Check a node with unknown types leads to naming them, not to a dead end", async function () {
    await fresh({ clean: true, ble: true });
    await connectReal("#gStartCheck");
    await page.click("#gCheckBtns button:has-text('Continue')");
    await onStep("sensors");
    await textMatches("#gAlert", "Name the sensor values first");
    await page.locator("#gUnknownList button").first().click();
    for (var i = 0; i < 3; i++) { await page.fill("#gLearnRows tr:nth-child(" + (i + 1) + ") input", ["a", "b", "c"][i]); }
    await page.click("#gLearnSave");
    await page.click("#gSensorsDone"); await onStep("review");
    assert.ok(await page.isEnabled("#gReviewNext"));
    assert.ok(/Sensor 5 \(METER TER12\) is connected but not in this setup/.test(await txt("#gReviewWarn")), "Review names the sensor left out");
    assert.ok(await page.evaluate(function () { return !!localStorage.getItem("sdi12.models"); }), "a type learned on a real node is kept");
    await page.click("[data-step=review] [data-back]"); await onStep("sensors");
  });

  await check("fix: the PIN and the open naming panel don't carry over to the next node, nor between practice and a real node", async function () {
    await practiceStart();
    await page.locator("#gUnknownList button").first().click();
    assert.ok(await page.isVisible("#gLearn"));
    await page.evaluate(function () { document.getElementById("gAnother").click(); });
    await onStep("start");
    assert.strictEqual(await page.inputValue("#gPin"), ""); assert.strictEqual(await page.inputValue("#pin"), "");
    await page.click("#gStartPractice");
    assert.strictEqual(await page.inputValue("#gPin"), "123456");
    await page.click("[data-step=connect] [data-back]"); await page.click("#gStartSetup");
    assert.strictEqual(await page.inputValue("#gPin"), "", "no practice PIN for a real node");
    await page.fill("#gPin", "ABCDEF");
    await page.click("[data-step=connect] [data-back]"); await page.click("#gStartPractice");
    assert.strictEqual(await page.inputValue("#gPin"), "123456");
    await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Start fresh')"); await onStep("sensors");
    assert.ok(await page.isHidden("#gLearn"));
  });

  await check("fix: a PIN typed in the console is masked, not in the history, and not saved as a command", async function () {
    await fresh();
    await page.click("#tabAdvanced"); await page.check("#connFake"); await page.check("#fakePin"); await page.fill("#pin", "123456"); await page.click("#connect");
    await textMatches("#log", "Connected \\(");
    await page.fill("#consoleInput", "654321"); await page.click("#consoleSend");
    await textMatches("#log", "Incorrect|ERROR");
    await until(function () { return !window.__sdi12.busy; });
    assert.ok(!/654321/.test(await txt("#log")) && !/123456/.test(await txt("#log")));
    await page.focus("#consoleInput"); await page.keyboard.press("ArrowUp");
    assert.ok(!/654321/.test(await page.inputValue("#consoleInput")));
    await page.fill("#consoleInput", "654321"); await page.click("#cmdSaveCustom");
    assert.ok(!/654321/.test(await page.evaluate(function () { return localStorage.getItem("sdi12.customCmds") || ""; })));
  });

  await check("fix: a connection that fails part-way closes the Bluetooth link", async function () {
    await fresh({ ble: true });
    await page.evaluate(function () { window.__bleOpts = { node: { requirePin: true }, muteOn: "999999" }; });
    await page.click("#gStartSetup"); await page.fill("#gPin", "999999"); await page.click("#gConnect");
    await until(function () { return window.__ble.device && !document.getElementById("gAlert").hidden && document.getElementById("gAlert").textContent; }, null, 60000);
    assert.strictEqual(await page.evaluate(function () { return window.__ble.device.gatt.connected; }), false);
    await page.fill("#gPin", "123456"); await page.click("#gConnect"); await onStep("check", 60000);   // and it can be tried again
  });

  await check("fix: the Files jump link scrolls to the files", async function () {
    await fresh({ width: 390, height: 844 });
    await page.click("#tabAdvanced");
    await page.click(".adv-jump a:has-text('Files')"); await page.waitForTimeout(200);
    var top = await page.evaluate(function () { return document.getElementById("loadProfileBtn").getBoundingClientRect().top; });
    assert.ok(top > -2 && top < 844, "on screen: " + top);
  });

  await check("fix: Check a node keeps the node's exact interval", async function () {
    await fresh({ ble: true });
    await page.click("#gStartCheck"); await page.fill("#gPin", "123456");
    await page.evaluate(function () { var w = FakeNode.prototype.write; FakeNode.prototype.write = function (t) { if (!this.__t) { this.__t = 1; this.state.TDC = "100000"; } return w.call(this, t); }; });
    await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Continue')");
    assert.ok((await page.evaluate(function () { return window.__sdi12.gen.commands; })).indexOf("AT+TDC=100000") >= 0);
  });

  await check("fix: the log stays fast when it is long", async function () {
    await fresh();
    var ms = await page.evaluate(function () { var B = window.__sdi12; for (var i = 0; i < 10000; i++) { B.log("<", "x".repeat(60)); } var t = performance.now(); for (i = 0; i < 500; i++) { B.log("<", "x".repeat(60)); } return performance.now() - t; });
    assert.ok(ms < 150, "500 lines took " + Math.round(ms) + " ms");
  });

  await check("practice types are not kept: not in the browser, dropped for a real node, and a practice file is refused there", async function () {
    await fresh({ clean: true, ble: true });
    await page.click("#gStartPractice"); await page.click("#gConnect"); await onStep("check");
    await until(function () { return document.getElementById("gCheckBtns").children.length > 0; }, null, 90000);
    await page.click("#gCheckBtns button:has-text('Keep these')"); await onStep("sensors");
    await page.locator("#gUnknownList button").first().click();
    for (var i = 0; i < 3; i++) { await page.fill("#gLearnRows tr:nth-child(" + (i + 1) + ") input", ["a", "b", "c"][i]); }
    await page.click("#gLearnSave");
    await textMatches("#gFindMsg", "for practice only");
    assert.ok(!/fields/.test(await page.evaluate(function () { return localStorage.getItem("sdi12.models") || ""; })));
    await page.evaluate(function () { document.getElementById("nodeName").value = "P"; });
    var wait = page.waitForEvent("download"); await page.evaluate(function () { document.getElementById("saveProfile").click(); });
    var f = { text: fs.readFileSync(await (await wait).path(), "utf8") }, p = path.join(require("os").tmpdir(), "sdi12-practice-test.json"); fs.writeFileSync(p, f.text);
    await page.evaluate(function () { document.getElementById("gAnother").click(); }); await onStep("start");
    await page.setInputFiles("#gLoad", p);
    await page.click("#gStartSetup");
    await textMatches("#gAlert", "saved in practice mode");
    assert.strictEqual(await page.evaluate(function () { return Object.keys(CATALOG).length; }), 1, "still there for practice");
    await page.evaluate(function () { document.getElementById("gStartFileClear").click(); });
    await connectReal();
    assert.strictEqual(await page.evaluate(function () { return Object.keys(CATALOG).length; }), 0, "gone for a real node");
  });

  await check("sub-band: Send asks before changing it; Cancel keeps it and still sends the setup", async function () {
    await bleToSensors({ node: { che: "1" } });
    await page.evaluate(function () { window.__ble.node.joined = true; });   // on another lab's network
    await cancelAll();
    await page.click("#gSensorsDone"); await page.fill("#gNodeName", "Other-lab"); await page.click("#gReviewNext");
    await textMatches("#gSendSummary", "sub-band\\) is 1, but our network uses 2.*asks whether to change it", 60000);
    assert.ok(!/can't join/.test(await txt("#gSendSummary")));
    await page.click("#gSendGo");
    await textMatches("#gSendResult", "All 51 settings saved and checked", 90000);
    assert.ok(/from 1 to 2/.test(await page.evaluate(function () { return window.__asked.join(); })));
    assert.ok(!/> AT\+CHE=2|> ATZ/.test(await txt("#gLog")), "nothing changed, no restart");
  });

  if (ctx) { await ctx.close(); }
  await browser.close();
  console.log("\n" + passed + " passed" + (failed ? ", " + failed + " FAILED" : ""));
})().catch(function (e) { console.error(e); process.exit(1); });
