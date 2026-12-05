// Run: NODE_PATH=/opt/npm-tools/node_modules node ui-test.js
var path = require("path");
var assert = require("assert");
var playwright = require("playwright");

(async function () {
  var browser = await playwright.chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  var page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
  var errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); });
  page.on("console", function (m) { if (m.type() === "error") { errors.push(m.text()); } });
  page.on("dialog", function (d) { d.accept(); });

  await page.goto("file://" + path.join(__dirname, "sdi12-node-setup-poc.html"));
  if (errors.length) { console.log("STOP  the page crashed while loading, so no check can pass:\n      " + errors.join("\n      ")); await browser.close(); process.exit(1); }
  var passed = 0;
  async function check(name, fn) {
    try { await fn(); passed++; console.log("PASS  " + name); }
    catch (e) { console.log("FAIL  " + name + "\n      " + e.message); process.exitCode = 1; }
  }

  await check("default profile generates the verified bench config", async function () {
    var text = await page.textContent("#cmdList");
    assert.ok(text.indexOf("AT+COMMAND3=3C!,2,2,0") > -1);
    assert.ok(text.indexOf("AT+DATACONV6=1,2+2,2+3,2+4,2") > -1);
    assert.ok(text.indexOf("AT+ADR=0") < text.indexOf("AT+DR=3"));
    assert.ok((await page.textContent("#chips")).indexOf("27 of 242") > -1);
  });

  await check("formatter text is generated with the right SENSOR_CONFIG", async function () {
    var f = await page.inputValue("#formatterText");
    assert.ok(/var SENSOR_CONFIG = \[6, 6, 6, 0, 0, 0, 0, 0, 0\];/.test(f));
  });

  await check("changing a sensor to sequential updates the slots", async function () {
    await page.selectOption("#sensorRows tr:nth-child(3) td:nth-child(3) select", "sequential");
    var text = await page.textContent("#cmdList");
    assert.ok(text.indexOf("AT+COMMAND5=3M!,2,1,1") > -1, text);
    await page.selectOption("#sensorRows tr:nth-child(3) td:nth-child(3) select", "concurrent");
  });

  await check("duplicate address shows an error and disables push", async function () {
    await page.selectOption("#sensorRows tr:nth-child(2) td:nth-child(1) select", "1");
    assert.ok((await page.textContent("#genErrors")).indexOf("used twice") > -1);
    await page.selectOption("#sensorRows tr:nth-child(2) td:nth-child(1) select", "2");
    assert.ok((await page.textContent("#genErrors")) === "");
  });

  await check("fake node: connect auto-scans node settings and sensors", async function () {
    assert.ok(/^0-9$/.test(await page.inputValue("#probeList")));
    await page.fill("#pin", "123456");
    await page.click("#connect");
    await page.waitForFunction(function () { return /addresses answered/.test(document.getElementById("scanBanner").textContent); }, null, { timeout: 40000 });
    assert.ok(/Firmware v1\.3\.2/.test(await page.textContent("#status")));
    var nc = await page.textContent("#nodeCheck");
    assert.ok(/leftover/.test(nc), nc);
    var t = await page.textContent("#detectRows");
    assert.ok(t.indexOf("concurrent works") > -1, t);
    assert.ok(t.indexOf("sequential (concurrent did not work") > -1, t);
    assert.ok(t.indexOf("Not in the catalog") > -1 && t.indexOf("TER12") > -1, t);
    assert.ok(t.indexOf("no response") > -1, t);
    assert.ok(t.indexOf("start reply said 4") > -1, "mismatch between declared and returned values is shown");
    assert.ok(await page.isEnabled("#useDetected"));
    assert.ok(/has not been changed/.test(await page.textContent("#scanBanner")));
    var rows = await page.textContent("#sensorRows");
    assert.ok(rows.indexOf("serial") === -1, "auto-scan must not touch the sensor table");
  });

  await check("fake node: read shows leftovers", async function () {
    await page.click("#btnRead");
    await page.waitForFunction(function () { return document.getElementById("banner").textContent.length > 0; }, null, { timeout: 20000 });
    var banner = await page.textContent("#banner");
    assert.ok(/leftover/.test(banner), banner);
    var diff = await page.textContent("#diffRows");
    assert.ok(diff.indexOf("DATACUT1") > -1 && diff.indexOf("32,2,1~32") > -1);
    assert.ok(diff.indexOf("ALLDATAMOD") > -1);
  });

  await check("fake node: push then verify is all green", async function () {
    await page.click("#btnPush");
    await page.waitForFunction(function () { return /Read back/.test(document.getElementById("banner").textContent) || /do not read back/.test(document.getElementById("banner").textContent); }, null, { timeout: 30000 });
    var banner = await page.textContent("#banner");
    assert.ok(/all 51 settings match/.test(banner), banner);
    assert.ok(await page.$("#banner .banner.ok"));
  });

  await check("verify only after push stays green", async function () {
    await page.click("#btnVerify");
    await page.waitForFunction(function () { return /Verified/.test(document.getElementById("banner").textContent); }, null, { timeout: 20000 });
  });

  await check("console: sends a raw command and shows the reply and history", async function () {
    await page.fill("#consoleInput", "AT+VER=?");
    await page.press("#consoleInput", "Enter");
    await page.waitForFunction(function () { return /< .*1\.3\.2/.test(document.getElementById("log").textContent); }, null, { timeout: 10000 });
    await page.waitForFunction(function () { return !document.getElementById("consoleInput").disabled; });
    await page.press("#consoleInput", "ArrowUp");
    assert.strictEqual(await page.inputValue("#consoleInput"), "AT+VER=?");
    await page.fill("#consoleInput", "AT+BOGUS=1");
    await page.fill("#consoleTimeout", "1");
    await page.press("#consoleInput", "Enter");
    await page.waitForFunction(function () { return /> AT\+BOGUS=1/.test(document.getElementById("log").textContent); }, null, { timeout: 10000 });
    await page.waitForFunction(function () { return !document.getElementById("consoleInput").disabled; }, null, { timeout: 10000 });
    await page.fill("#consoleTimeout", "");
  });

  await check("use detected sensors: table, serials and mixed-mode commands", async function () {
    await page.click("#useDetected");
    var cmds = await page.textContent("#cmdList");
    assert.ok(cmds.indexOf("AT+COMMAND2=2C!,2,2,0") > -1, cmds);
    assert.ok(cmds.indexOf("AT+COMMAND5=3M!,2,1,1") > -1, cmds);
    assert.ok((await page.textContent("#sensorRows")).indexOf("SX14000000536") > -1);
    assert.ok((await page.textContent("#chips")).indexOf("27 of 242") > -1);
  });

  await check("push the detected (mixed-mode) config and read it back", async function () {
    await page.click("#btnPush");
    await page.waitForFunction(function () { return /Read back|do not read back/.test(document.getElementById("banner").textContent); }, null, { timeout: 30000 });
    var banner = await page.textContent("#banner");
    assert.ok(/all 51 settings match/.test(banner), banner);
  });

  await check("changing an address clears that sensor's detected facts", async function () {
    await page.selectOption("#sensorRows tr:nth-child(3) td:nth-child(1) select", "6");
    var row = await page.textContent("#sensorRows tr:nth-child(3)");
    assert.ok(row.indexOf("SX14000000536") === -1, row);
    await page.selectOption("#sensorRows tr:nth-child(3) td:nth-child(1) select", "3");
  });

  await page.screenshot({ path: path.join(__dirname, "shot-after-push.png"), fullPage: true });

  await check("fake node with PIN: missing PIN fails clearly, then PIN works", async function () {
    await page.click("#disconnect");
    await page.check("#fakePin");
    await page.fill("#pin", "");
    await page.click("#connect");
    await page.waitForFunction(function () { return /PIN/.test(document.getElementById("scanBanner").textContent); }, null, { timeout: 10000 });
    await page.click("#btnRead");
    await page.waitForFunction(function () { return /PIN/.test(document.getElementById("banner").textContent); }, null, { timeout: 10000 });
    await page.fill("#pin", "123456");
    await page.click("#btnRead");
    await page.waitForFunction(function () { return /already matches|Read 51|Review/.test(document.getElementById("banner").textContent); }, null, { timeout: 20000 });
  });

  await check("log never contains the PIN", async function () {
    var log = await page.textContent("#log");
    assert.ok(log.indexOf("123456") === -1);
    assert.ok(log.indexOf("(PIN)") > -1);
  });

  await check("save profile downloads valid JSON", async function () {
    var dl = page.waitForEvent("download");
    await page.click("#saveProfile");
    var d = await dl;
    var p = await d.path();
    var j = JSON.parse(require("fs").readFileSync(p, "utf8"));
    assert.strictEqual(j.sensors.length, 3);
    assert.ok(j.sensors[0].serial === "SX14000000530" && j.sensors[1].serial === "SX14000000367");
    assert.ok(!("pin" in j));
  });

  await check("re-address: a new sensor at 0 is found, moved to a free address, and becomes usable", async function () {
    await page.click("#disconnect");
    await page.uncheck("#fakePin");
    await page.check("#fakeNew");
    await page.click("#connect");
    await page.waitForFunction(function () { return /addresses answered/.test(document.getElementById("scanBanner").textContent); }, null, { timeout: 60000 });
    var rows = await page.textContent("#detectRows");
    assert.ok(rows.indexOf("SX14000000999") > -1 && rows.indexOf("outside 1-9") > -1, rows);
    var opts = await page.$$eval("#detectRows select.newAddr option", function (os) { return os.map(function (o) { return o.value; }); });
    assert.deepStrictEqual(opts, ["4", "6", "7", "8", "9"]);
    await page.click("#detectRows button.chgAddr");
    await page.waitForFunction(function () { return /is now at address 4/.test(document.getElementById("scanBanner").textContent); }, null, { timeout: 30000 });
    var after = await page.textContent("#detectRows");
    assert.ok(after.indexOf("outside 1-9") === -1, after);
    assert.ok(await page.$("#detectRows button.chgAddr") === null);
    await page.click("#useDetected");
    var profile = await page.textContent("#sensorRows");
    assert.ok(profile.indexOf("SX14000000999") > -1);
    await page.uncheck("#fakeNew");
  });

  await check("name filter: field is hidden for the fake node, shown for Bluetooth, and builds a namePrefix request", async function () {
    assert.ok(await page.isHidden("#prefixWrap"));
    var req = await page.evaluate(function () {
      var seen = null;
      Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { requestDevice: function (r) { seen = r; return Promise.reject(new Error("stop")); } } });
      document.getElementById("connBle").disabled = false;
      document.getElementById("connBle").click();
      document.getElementById("namePrefix").value = "SDI";
      document.getElementById("namePrefix").dispatchEvent(new Event("input"));
      return new Promise(function (resolve) {
        document.getElementById("disconnect").click();
        setTimeout(function () { document.getElementById("connect").click(); setTimeout(function () { resolve(seen); }, 300); }, 300);
      });
    });
    assert.deepStrictEqual(req.filters, [{ namePrefix: "SDI" }]);
    assert.ok(await page.isVisible("#prefixWrap"));
    await page.click("#connFake");
  });

  await check("no page errors", async function () { assert.deepStrictEqual(errors, []); });

  console.log("\n" + passed + " passed" + (process.exitCode ? ", with failures" : ""));
  await browser.close();
})();
