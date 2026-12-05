// Run: NODE_PATH=/opt/npm-tools/node_modules node ui-test-lite.js
var path = require("path");
var assert = require("assert");
var playwright = require("playwright");
(async function () {
  var browser = await playwright.chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  var page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  var errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); });
  page.on("console", function (m) { if (m.type() === "error") { errors.push(m.text()); } });
  page.on("dialog", function (d) { d.accept(); });
  await page.goto("file://" + path.join(__dirname, "sdi12-node-setup-lite.html"));
  if (errors.length) { console.log("STOP  the page crashed while loading, so no check can pass:\n      " + errors.join("\n      ")); await browser.close(); process.exit(1); }
  var passed = 0;
  async function check(name, fn) {
    try { await fn(); passed++; console.log("PASS  " + name); }
    catch (e) { console.log("FAIL  " + name + "\n      " + e.message); process.exitCode = 1; }
  }
  async function done(sel, re, t) { await page.waitForFunction(function (a) { return new RegExp(a[1]).test(document.querySelector(a[0]).textContent); }, [sel, re], { timeout: t || 60000 }); }

  await check("starts disconnected: empty sensor list, no wiring table, reason shown", async function () {
    assert.ok(await page.isDisabled("#btnNext"));
    assert.ok(/Not connected/.test(await page.textContent("#scanWhy")));
    assert.ok(/at least one sensor/.test(await page.textContent("#genErrors")));
    assert.ok(!/12v_OUT/.test(await page.textContent("body")));
  });

  await check("connect sends nothing until the PIN; Unlock sends the PIN first, then AT+VER", async function () {
    await page.check("#fakeNew");
    await page.click("#connect");
    await done("#scanMsg", "Nothing has been sent", 10000);
    assert.ok(!/> /.test(await page.textContent("#log")), "no command before the PIN");
    await page.fill("#pin", "123456");
    await page.click("#unlock");
    await page.waitForFunction(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); }, null, { timeout: 20000 });
    var log = await page.textContent("#log");
    assert.ok(log.indexOf("> (PIN)") > -1 && log.indexOf("> (PIN)") < log.indexOf("> AT+VER=?"), "PIN before AT+VER");
    assert.ok(log.indexOf("CFGDEV=1I!") === -1, "no scan expected");
  });

  await check("Address new sensor: found at 0, skips occupied addresses, lands on 4 and is added", async function () {
    await page.click("#btnNext");
    await done("#scanMsg", "is now address 4");
    var rows = await page.textContent("#sensorRows");
    assert.ok(rows.indexOf("SX14000000999") > -1, rows);
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), 1);
    assert.ok(/wire the next sensor/i.test(await page.textContent("#scanMsg")));
    var cmds = await page.textContent("#cmdList");
    assert.ok(cmds.indexOf("AT+COMMAND1=4C!,") > -1, cmds);
  });

  await check("pressing it again with nothing at 0 says so", async function () {
    await page.click("#btnNext");
    await done("#scanMsg", "Nothing answers at address 0");
  });

  await check("fast path: no start+read test, no redundant identifies", async function () {
    var log = await page.textContent("#log");
    assert.ok(log.indexOf("AT+CFGDEV=0C!") === -1 && log.indexOf("AT+CFGDEV=4C!") === -1, "catalog-verified model should not be test-read");
    var n0 = (log.match(/> AT\+CFGDEV=0I!,0/g) || []).length;
    assert.strictEqual(n0, 2, "0I! only for the initial look (1) and the 'nothing at 0' press (1)");
  });

  await check("scan bus lists results and leaves the table untouched until Add to table", async function () {
    await page.click("#btnScan");
    await done("#scanMsg", "Review, then Add to table");
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), 1);
    assert.ok(await page.isVisible("#scanBox"));
    var found = await page.textContent("#scanRows");
    assert.ok(found.indexOf("SX14000000530") > -1 && found.indexOf("SX14000000999") > -1, found);
    assert.ok(/not in catalog/.test(await page.textContent("#scanMsg")));
    await page.click("#dismissScan");
    assert.ok(await page.isHidden("#scanBox"));
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), 1);
  });

  await check("scan again, Add to table: merges; an existing entry with a different serial needs confirmation", async function () {
    await page.evaluate(function () { window.__confirms = []; window.confirm = function (m) { window.__confirms.push(m); return false; }; });
    // plant a conflicting entry at address 1
    await page.evaluate(function () { var p = window.__sdi12.profile; p.sensors.push({ address: 1, model: "solyx14", mode: "concurrent", serial: "OTHER" }); });
    await page.click("#btnScan");
    await done("#scanMsg", "Review, then Add to table");
    await page.click("#useScan");
    var msgs = await page.evaluate(function () { return window.__confirms; });
    assert.strictEqual(msgs.length, 1);
    assert.ok(/address 1/.test(msgs[0]));
    assert.ok(await page.isVisible("#scanBox"), "declined: results still there");
    await page.evaluate(function () { window.confirm = function () { return true; }; });
    await page.click("#useScan");
    var rows = await page.textContent("#sensorRows");
    assert.ok(rows.indexOf("SX14000000530") > -1 && rows.indexOf("OTHER") === -1, rows);
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), 4);
  });

  await check("second new sensor: auto skips 5 (occupied), uses 6; known-empty 6 is not re-identified before the change", async function () {
    await page.evaluate(function () { window.__sdi12.transport.sensors[0] = { id: "014METER   SLYX14100SX14000000777", c: { ttt: 1, n: 4 }, m: { ttt: 1, n: 3 }, data: "+1.01+18.0+1" }; });
    var before = ((await page.textContent("#log")).match(/> AT\+CFGDEV=6I!,0/g) || []).length;
    await page.click("#btnNext");
    await done("#scanMsg", "is now address 6");
    var after = ((await page.textContent("#log")).match(/> AT\+CFGDEV=6I!,0/g) || []).length;
    assert.strictEqual(after - before, 1, "only the post-change verification identifies address 6");
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), 5);
  });

  await check("re-address from the table refuses an address another sensor already answers on", async function () {
    var before = await page.$$eval("#sensorRows tr td:first-child", function (t) { return t.map(function (x) { return x.textContent; }); });
    assert.deepStrictEqual(before, ["1", "2", "3", "4", "6"]);
    await page.evaluate(function () { window.confirm = function () { return true; }; });
    await page.click("#sensorRows tr:nth-child(5) .rowAct button");   // 6 -> 5, but a TER12 (not in the table) is at 5
    await done("#scanMsg", "already answers at address 5");
    var after = await page.$$eval("#sensorRows tr td:first-child", function (t) { return t.map(function (x) { return x.textContent; }); });
    assert.deepStrictEqual(after, before);
  });

  await check("read shows leftovers, push verifies clean", async function () {
    await page.click("#btnRead");
    await done("#cfgMsg", "differs");
    assert.ok((await page.textContent("#diffRows")).indexOf("DATACUT1") > -1);
    await page.click("#btnPush");
    await done("#cfgMsg", "Read back: all \\d+ match", 60000);
    await page.click("#btnVerify");
    await done("#cfgMsg", "Verified");
  });

  await check("console sends a command, keeps history, logs everything", async function () {
    await page.fill("#consoleInput", "AT+VER=?");
    await page.press("#consoleInput", "Enter");
    await done("#log", "< .*1\\.3\\.2", 10000);
    await page.waitForFunction(function () { return !document.getElementById("consoleInput").disabled; });
    await page.press("#consoleInput", "ArrowUp");
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+VER=?");
    var log = await page.textContent("#log");
    assert.ok(/Pushed \d+ commands/.test(log) && /is now address 4/.test(log) && /Connected \(fake node\)/.test(log));
  });

  await check("profile save works", async function () {
    var dl = page.waitForEvent("download");
    await page.click("#saveProfile");
    var j = JSON.parse(require("fs").readFileSync(await (await dl).path(), "utf8"));
    assert.strictEqual(j.sensors.length, 5);
    assert.ok(!("pin" in j));
  });

  await check("fake node with PIN: scan skipped with a notice, then PIN works", async function () {
    await page.click("#disconnect");
    await page.uncheck("#fakeNew"); await page.check("#fakePin");
    await page.fill("#pin", "");
    await page.click("#connect");
    await done("#scanMsg", "PIN", 10000);
    await page.fill("#pin", "999999");
    await page.click("#unlock");
    await done("#scanMsg", "rejected the PIN", 10000);
    await page.fill("#pin", "123456");
    await page.press("#pin", "Enter");
    await page.waitForFunction(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); }, null, { timeout: 20000 });
    await page.click("#btnScan");
    await done("#scanMsg", "answered");
    var lg = await page.textContent("#log");
    assert.ok(lg.indexOf("123456") === -1 && lg.indexOf("999999") === -1);
  });

  await check("learn from a scan: unknown TER12 at 5 gets a Learn button; saving adds it and the formatter decodes it", async function () {
    await page.evaluate(function () { try { localStorage.removeItem("sdi12.models"); } catch (e) {} });
    await page.click("#btnScan");
    await done("#scanMsg", "press Learn");
    await page.click("#scanRows .learnBtn");
    assert.ok(await page.isVisible("#learnBox"));
    assert.ok(/TER12/.test(await page.textContent("#learnTitle")));
    assert.strictEqual(await page.inputValue("#learnKey"), "TER12");
    var names = ["VWC_raw", "temperature_C", "bulk_EC_uS_cm"];
    for (var i = 0; i < 3; i++) { await page.fill("#learnRows tr:nth-child(" + (i + 1) + ") input[type=text]", names[i]); }
    await page.fill("#learnPrefix", "TEROS12");
    assert.ok(/21\.3/.test(await page.textContent("#learnRows")));
    await page.click("#learnAgain");
    await done("#log", "Learn: reading 2: .*consistent", 30000);
    await page.click("#learnSave");
    await done("#scanMsg", "Saved model TER12");
    var rows = await page.textContent("#sensorRows");
    assert.ok(/T12-00024895/.test(rows), rows);
    var f = await page.inputValue("#formatterText");
    assert.ok(/else if \(sensorType === 7 && ptr \+ 6 <= dataBytes.length\)/.test(f), "formatter has the learned type as a master-style block");
    assert.ok(/SENSOR_CONFIG = \[[0-9], [0-9], [0-9], [0-9], 7, [0-9], [0-9], [0-9], [0-9]\]/.test(f), f.slice(0, 400));
    assert.ok(/AT\+DATACONV\w=1,2\+2,2\+3,2\n/.test(await page.textContent("#cmdList") + "\n"));
    var lib = await page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.models") || "{}"); });
    assert.ok(lib.TER12 && lib.TER12.fields.length === 3);
    assert.ok(/TER12/.test(await page.textContent("#modelRows")));
  });

  await check("learned model is recognized next time: address new sensor with another TER12 adds it directly", async function () {
    // free addresses 4 and 6: unplug those fake sensors and drop their rows
    await page.evaluate(function () { var s = window.__sdi12.transport.sensors; delete s[4]; delete s[6]; });
    for (var a of ["6", "4"]) {
      var rows = await page.$$("#sensorRows tr");
      for (var r of rows) { if ((await r.$eval("td", function (td) { return td.textContent; })) === a) { await (await r.$("td:last-child button")).click(); break; } }
    }
    await page.evaluate(function () { window.__sdi12.transport.sensors[0] = { id: "014METER   TER12 112T12-00099999", c: { ttt: 1, n: 3 }, m: { ttt: 1, n: 3 }, data: "+1700+19.9+5" }; });
    await page.selectOption("#nextAddr", "auto");
    await page.click("#btnNext");
    await done("#scanMsg", "is now address");
    assert.ok(/Added/.test(await page.textContent("#scanMsg")));
    assert.ok(/T12-00099999/.test(await page.textContent("#sensorRows")));
  });

  await check("address new sensor with an unknown model opens Learn", async function () {
    var n = await page.$$eval("#sensorRows tr", function (t) { return t.length; });
    await page.evaluate(function () { window.__sdi12.transport.sensors[0] = { id: "014ACME    PH1   001PH-7", c: null, m: { ttt: 2, n: 2 }, data: "+7.02-0.4" }; });
    await page.click("#btnNext");
    await page.waitForFunction(function () { return !document.getElementById("learnBox").hidden; }, null, { timeout: 60000 });
    assert.ok(/M!, ttt 2/.test(await page.textContent("#learnTitle")));
    var sel = await page.$$eval("#learnRows select", function (s) { return s.map(function (x) { return x.value; }); });
    assert.deepStrictEqual(sel, ["2", "100", "2", "10"], "bytes/div proposed from decimals");
    await page.fill("#learnRows tr:nth-child(1) input[type=text]", "pH");
    await page.fill("#learnRows tr:nth-child(2) input[type=text]", "redox_V");
    await page.click("#learnSave");
    await done("#scanMsg", "Saved model PH1");
    assert.ok(/ACME PH1/.test(await page.textContent("#sensorRows")));
    assert.ok(/M!,3,1,1/.test(await page.textContent("#cmdList")));
    await page.click("#learnCancel").catch(function () {});
  });

  await check("export CSV and printable sheet of the configured sensors", async function () {
    await page.fill("#nodeName", "Creek-03");
    await page.fill("#nodeId", "A840410000000000");
    await page.fill("#site", "Plot B");
    var dl = page.waitForEvent("download");
    await page.click("#exportCsv");
    var d = await dl;
    assert.ok(/^Creek-03-\d{4}-\d\d-\d\d\.csv$/.test(d.suggestedFilename()), d.suggestedFilename());
    var csv = require("fs").readFileSync(await d.path(), "utf8").trim().split("\r\n");
    var n = await page.$$eval("#sensorRows tr", function (t) { return t.length; });
    assert.strictEqual(csv.length, n + 1);
    assert.ok(csv.slice(1).every(function (l) { return l.indexOf("Creek-03,A840410000000000,Plot B,1.3.2,") === 0; }), csv[1]);
    assert.ok(csv.some(function (l) { return /TER12/.test(l) && /,yes,"\[/.test(l); }), "learned model rows flagged as added formatter types");
    assert.ok(/formatter_type,formatter_type_added,formatter_sensor_config/.test(csv[0]));
    var dl3 = page.waitForEvent("download");
    await page.click("#exportFormatter");
    var d3 = await dl3;
    assert.ok(/-formatter\.js$/.test(d3.suggestedFilename()));
    var js = require("fs").readFileSync(await d3.path(), "utf8");
    assert.ok(/Changes from the master/.test(js) && /function decodeUplink/.test(js));
    var dl2 = page.waitForEvent("download");
    await page.click("#exportSheet");
    var html = require("fs").readFileSync(await (await dl2).path(), "utf8");
    assert.ok(/deployment record/.test(html) && /Payload layout/.test(html) && /AT\+CMDEAR/.test(html));
    assert.ok(/<h1>Creek-03<\/h1>/.test(html) && /Appendix: Things Stack formatter/.test(html) && /function decodeUplink\(input\)/.test(html));
    assert.ok(/Things Stack formatter for this node/.test(html) && /Added sensor type/.test(html) && /else if \(sensorType === \d+ &amp;&amp;/.test(html), "sheet lists formatter edits with code");
    var p2 = await browser.newPage();
    await p2.setContent(html);
    assert.ok((await p2.$$("table")).length >= 3);
    await p2.close();
  });

  await check("a sensor in the table can be reset to address 0 (factory) and leaves the table", async function () {
    await page.evaluate(function () { window.confirm = function () { return true; }; });
    var n = await page.$$eval("#sensorRows tr", function (t) { return t.length; });
    await page.selectOption("#sensorRows tr:nth-child(2) .rowAct select", "0");
    await page.click("#sensorRows tr:nth-child(2) .rowAct button");
    await done("#scanMsg", "now at 0 \\(factory default\\); removed from the table");
    assert.strictEqual(await page.$$eval("#sensorRows tr", function (t) { return t.length; }), n - 1);
  });

  await page.screenshot({ path: path.join(__dirname, "shot-lite.png") });
  await check("no page errors", async function () { assert.deepStrictEqual(errors, []); });
  console.log("\n" + passed + " passed");
  await browser.close();
})();
