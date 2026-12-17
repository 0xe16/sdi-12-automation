// Run: NODE_PATH=/opt/npm-tools/node_modules node ui-test-v3.js
var path = require("path"), assert = require("assert"), fs = require("fs"), playwright = require("playwright");
(async function () {
  var browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
  var page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  var errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); });
  page.on("console", function (m) { if (m.type() === "error") { errors.push(m.text()); } });
  page.on("dialog", function (d) { d.accept(); });
  await page.goto("file://" + path.join(__dirname, "sdi12-node-setup-v3.html"));
  await page.evaluate(function (seed) { localStorage.clear(); localStorage.setItem("sdi12.models", seed); }, require("./test-seed.js"));
  await page.reload();
  if (errors.length) { console.log("STOP  the page crashed while loading, so no check can pass:\n      " + errors.join("\n      ")); await browser.close(); process.exit(1); }
  var passed = 0;
  async function check(name, fn) {
    try { await fn(); passed++; console.log("PASS  " + name); }
    catch (e) { console.log("FAIL  " + name + "\n      " + e.message); process.exitCode = 1; }
  }
  async function done(sel, re, t) { await page.waitForFunction(function (a) { return new RegExp(a[1]).test(document.querySelector(a[0]).textContent); }, [sel, re], { timeout: t || 60000 }); }
  async function idle() { await page.waitForFunction(function () { return !document.getElementById("consoleSend").disabled || !document.getElementById("disconnect").disabled === false; }, null, { timeout: 60000 }); }
  function rows(sel) { return page.$$eval(sel, function (t) { return t.length; }); }
  function log() { return page.textContent("#log"); }

  await check("loads clean; v3 title", async function () {
    assert.ok(/v3/.test(await page.textContent("h1")));
    assert.deepStrictEqual(errors, []);
  });

  await check("add a sensor by hand (no discovery): row, address picker, commands", async function () {
    await page.click("#addSensor");
    assert.strictEqual(await rows("#sensorRows tr"), 1);
    await page.selectOption("#sensorRows tr:first-child td:first-child select", "3");
    await page.fill("#sensorRows tr:first-child input[placeholder=serial]", "SX-HAND-1");
    var cmds = await page.textContent("#cmdList");
    assert.ok(/AT\+COMMAND1=3C!/.test(cmds), cmds);
    assert.strictEqual(await page.evaluate(function () { return window.__sdi12.profile.sensors[0].serial; }), "SX-HAND-1");
  });

  await check("new model by hand: fields, padding, save; usable in the table", async function () {
    await page.click("#modelsBox summary");
    await page.click("#newModel");
    assert.ok(/New model \(by hand\)/.test(await page.textContent("#learnMode")));
    await page.fill("#learnKey", "PH100"); await page.fill("#learnLabel", "ACME pH 100"); await page.fill("#learnPrefix", "PH");
    await page.fill("#learnIdModel", "PH100"); await page.fill("#learnTtt", "2");
    await page.fill("#learnRows tr:nth-child(1) input[type=text]", "pH");
    await page.selectOption("#learnRows tr:nth-child(1) td:nth-child(6) select", "100");
    await page.click("#learnAddField");
    await page.fill("#learnRows tr:nth-child(2) input[type=text]", "temperature_C");
    await page.selectOption("#learnRows tr:nth-child(2) td:nth-child(6) select", "10");
    await page.click("#learnAddPad");
    assert.ok(await page.isEnabled("#learnSave"));
    assert.ok(await page.isHidden("#learnForce"));
    await page.click("#learnSave");
    await done("#scanMsg", "Saved model PH100");
    assert.ok(/PH100/.test(await page.textContent("#modelRows")));
    assert.strictEqual(await page.evaluate(function () { return CATALOG.PH100.dataconv; }), "1,2+2,2+3,2");
    await page.selectOption("#sensorRows tr:first-child td:nth-child(2) select", "PH100");
    var f = await page.inputValue("#formatterText");
    assert.ok(/result\[t6_pfx \+ "pH"\] = t6_0 \/ 100;/.test(f), "formatter got the hand-made type");
    var lib = await page.evaluate(function () { return JSON.parse(localStorage.getItem("sdi12.models")); });
    assert.ok(lib.PH100);
  });

  await check("edit a saved model: rename a field; formatter follows", async function () {
    await page.click("#modelRows tr:last-child .editModel");
    assert.ok(/Edit model/.test(await page.textContent("#learnMode")));
    assert.strictEqual(await page.inputValue("#learnKey"), "PH100");
    await page.fill("#learnRows tr:nth-child(2) input[type=text]", "temp_C");
    assert.ok(/commands and formatter will change/.test(await page.textContent("#learnMsg")));
    await page.click("#learnSave");
    await done("#scanMsg", "Updated model PH100");
    assert.ok(/"temp_C"/.test(await page.inputValue("#formatterText")));
    assert.ok(/edited/.test(await page.textContent("#modelRows")));
  });

  await check("force save: duplicate field names block Save, Force save warns and saves", async function () {
    await page.click("#newModel");
    await page.fill("#learnKey", "BAD1"); await page.fill("#learnIdModel", "BAD1");
    await page.click("#learnAddField");
    await page.fill("#learnRows tr:nth-child(2) input[type=text]", "value1");
    assert.ok(await page.isDisabled("#learnSave"));
    assert.ok(await page.isVisible("#learnForce"));
    var seen = [];
    page.once("dialog", function () {});
    await page.evaluate(function () { window.__c = []; window.confirm = function (m) { window.__c.push(m); return true; }; });
    await page.click("#learnForce");
    await done("#scanMsg", "Saved model BAD1");
    var c = await page.evaluate(function () { return window.__c; });
    assert.ok(/Force-save BAD1/.test(c[0]) && /used twice/.test(c[0]));
    assert.ok(/FORCE-SAVED/.test(await page.textContent("#modelRows")));
    assert.ok(/Force-saved model BAD1/.test(await log()));
  });

  await check("save a config file, clear the table, load the file back", async function () {
    await page.fill("#nodeName", "Creek-03");
    var dl = page.waitForEvent("download");
    await page.click("#saveProfile");
    var d = await dl;
    var id = await page.evaluate(function () { return window.__sdi12.gen.configId; });
    assert.strictEqual(d.suggestedFilename(), "Creek-03-" + id + ".json");
    var file = await d.path();
    var j = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(j.models.PH100 && j.sensors.length === 1 && j.nodeName === "Creek-03");
    await page.click("#sensorRows tr:first-child td:last-child button");
    await page.fill("#nodeName", "");
    await page.setInputFiles("#loadProfile", file);
    await done("#cfgMsg", "Loaded .*\\(config " + id + "\\)");
    assert.strictEqual(await rows("#sensorRows tr"), 1);
    assert.strictEqual(await page.inputValue("#nodeName"), "Creek-03");
    assert.strictEqual(await page.evaluate(function () { return localStorage.getItem("sdi12.configs"); }), null, "no config library any more");
    assert.ok(!(await page.$("#cfgLoad")));
  });

  await check("force-save a config file with errors (duplicate address) after a warning", async function () {
    await page.click("#addSensor");
    await page.evaluate(function () { var s = window.__sdi12.profile.sensors; s[1].address = s[0].address; });
    await page.fill("#tdcMin", "21");
    assert.ok(/used twice/.test(await page.textContent("#genErrors")));
    await page.evaluate(function () { window.__c = []; window.confirm = function (m) { window.__c.push(m); return true; }; });
    var dl = page.waitForEvent("download");
    await page.click("#saveProfile");
    var j = JSON.parse(fs.readFileSync(await (await dl).path(), "utf8"));
    assert.ok(j.forced && /used twice/.test(j.forced.join(" ")));
    assert.ok(/Save the file anyway/.test((await page.evaluate(function () { return window.__c; }))[0]));
    await page.click("#sensorRows tr:last-child td:last-child button");
    await page.click("#sensorRows tr:last-child td:last-child button");
    await page.fill("#tdcMin", "20");
  });

  await check("quick mode: connect, Address new sensor skips re-identify and C! test", async function () {
    await page.check("#quickMode");
    assert.ok(/no read-back/.test(await page.textContent("#btnPush")));
    await page.check("#fakeNew");
    await page.fill("#pin", "123456");
    await page.click("#connect");
    await page.waitForFunction(function () { return /FW v1\.3\.2/.test(document.getElementById("status").textContent); }, null, { timeout: 20000 });
    await page.click("#btnNext");
    await done("#scanMsg", "is now address 4 \\(sensor confirmed; not re-identified\\)");
    var l = await log();
    var after = l.slice(l.lastIndexOf("AT+CFGDEV=0A4!,0"));
    assert.ok(!/AT\+CFGDEV=4I!,0/.test(after) && !/4C!/.test(after), after);
    assert.ok(/SX14000000999/.test(await page.inputValue("#sensorRows tr:first-child input[placeholder=serial]")));
  });

  await check("quick scan: identify only, C! assumed, unknown TER12 listed", async function () {
    var before = (await log()).length;
    await page.click("#btnScan");
    await done("#scanMsg", "Quick scan");
    var l = (await log()).slice(before);
    assert.ok(!/C!,3,1|M!,3,1/.test(l), "no C!/M! tests in a quick scan");
    var t = await page.textContent("#scanRows");
    assert.ok(/C! \(assumed\)/.test(t) && /TER12/.test(t), t);
  });

  await check("re-address a discovered unknown sensor straight from the scan list (no model needed)", async function () {
    var r = await page.$$("#scanRows tr");
    var target = null;
    for (var x of r) { if (/TER12/.test(await x.textContent())) { target = x; } }
    var sel = await target.$(".scanAct select");
    await sel.selectOption("7");
    await (await target.$(".scanAct button")).click();
    await done("#scanMsg", "T12-00024895 now at 7");
    assert.ok(/^7/.test(await (await page.$$("#scanRows tr")).slice(-1)[0].textContent()) || /7/.test(await page.textContent("#scanRows")));
    assert.strictEqual(await page.evaluate(function () { return !!window.__sdi12.transport.sensors[7]; }), true);
  });

  await check("Learn on a quick-scan row takes a reading first, then opens the editor", async function () {
    var r = await page.$$("#scanRows tr");
    for (var x of r) { if (/TER12/.test(await x.textContent())) { await (await x.$(".learnBtn")).click(); } }
    await page.waitForFunction(function () { return !document.getElementById("learnBox").hidden; }, null, { timeout: 60000 });
    assert.ok(/Learn new model/.test(await page.textContent("#learnMode")));
    assert.ok(/1812/.test(await page.textContent("#learnRows")));
    await page.click("#learnCancel");
  });

  await check("console common commands: click sends, shift+click fills, address placeholder, custom button", async function () {
    var n0 = ((await log()).match(/> AT\+VER=\?/g) || []).length;
    await page.click("#cmdBtns button:has-text('Version')");
    await page.waitForFunction(function (n) { return (document.getElementById("log").textContent.match(/> AT\+VER=\?/g) || []).length > n; }, n0);
    await page.waitForFunction(function () { return !document.getElementById("consoleSend").disabled; });
    await page.selectOption("#cmdAddr", "2");
    assert.ok(await page.$("#cmdBtns button:has-text('Identify 2')"), "label follows the address");
    await page.click("#cmdBtns button:has-text('Identify 2')", { modifiers: ["Shift"] });
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+CFGDEV=2I!,0");
    await page.fill("#consoleInput", "AT+PAYVER=?");
    await page.click("#cmdSaveCustom");
    assert.ok(/AT\+PAYVER=\?/.test(await page.textContent("#cmdCustom")));
    await page.click("#cmdBtns button:has-text('ADR / DR')");
    await done("#log", "> AT\\+DR=\\?", 10000);
  });

  await check("quick push: writes, reports the config ID, no read-back", async function () {
    await page.waitForFunction(function () { return !document.getElementById("btnPush").disabled; }, null, { timeout: 30000 });
    var before = (await log()).length;
    await page.click("#btnPush");
    await done("#cfgMsg", "Quick mode: not read back");
    var l = (await log()).slice(before);
    assert.ok(/AT\+DR=3/.test(l) && !/AT\+ALLDATAMOD=\?/.test(l), "no read-back queries");
    assert.ok(/config [0-9a-f]{8}/.test(await page.textContent("#cfgMsg")));
  });

  await check("full mode again: Verify reads back and matches", async function () {
    await page.uncheck("#quickMode");
    await page.click("#btnVerify");
    await done("#cfgMsg", "Verified");
  });

  await check("9 sensors by hand at C!: too many slots, suggestion offered; Apply makes it fit in 15", async function () {
    var x;
    while ((x = await page.$("#sensorRows tr td:last-child button"))) { await x.click(); }
    assert.strictEqual(await rows("#sensorRows tr"), 0);
    for (var i = 0; i < 9; i++) { await page.click("#addSensor"); }
    var modes = await page.$$eval("#sensorRows tr td:nth-child(4) select", function (s) { return s.map(function (x) { return x.value; }); });
    for (var j = 0; j < modes.length; j++) {
      if (modes[j] !== "concurrent") { await page.selectOption("#sensorRows tr:nth-child(" + (j + 1) + ") td:nth-child(4) select", "concurrent"); }
    }
    assert.ok(/18 command slots/.test(await page.textContent("#genErrors")));
    assert.ok(/switch addresses 7, 8, 9 to one at a time/.test(await page.textContent("#modeSuggestion")), await page.textContent("#modeSuggestion"));
    await page.click("#applySuggestion");
    assert.strictEqual((await page.textContent("#genErrors")).trim(), "");
    assert.ok(/slots 15\/15/.test(await page.textContent("#chips")), await page.textContent("#chips"));
    var after = await page.$$eval("#sensorRows tr td:nth-child(4) select", function (s) { return s.map(function (x) { return x.value; }); });
    assert.deepStrictEqual(after, ["concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "sequential", "sequential", "sequential"]);
    assert.ok(/Applied the read-mode suggestion/.test(await log()));
  });

  await page.screenshot({ path: path.join(__dirname, "shot-v3.png") });
  await check("no page errors", async function () { assert.deepStrictEqual(errors, []); });
  console.log("\n" + passed + " passed");
  await browser.close();
})();
