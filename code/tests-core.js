// Run: node tests-core.js
var fs = require("fs");
var assert = require("assert");
var core = require("./src/core.js");
core.setFormatterTemplate(fs.readFileSync(__dirname + "/src/formatter-master.js", "utf8"));
// The catalog starts empty in the app; these tests use the bench-verified Solyx 14 example.
core.useExampleModels();

var passed = 0;
var pending = [];
var queue = Promise.resolve();
function test(name, fn) {
  // Sequential: some tests register learned models in the shared catalog.
  queue = queue.then(function () { return fn(); }).then(
    function () { passed++; console.log("PASS  " + name); },
    function (e) { console.log("FAIL  " + name + "\n      " + (e && e.message)); process.exitCode = 1; }
  );
}

var three = { tdcMinutes: 20, warmupMs: 5000, sensors: [
  { address: 1, model: "solyx14", mode: "concurrent" },
  { address: 2, model: "solyx14", mode: "concurrent" },
  { address: 3, model: "solyx14", mode: "concurrent" }
] };

test("three concurrent Solyx 14s reproduce the verified bench config exactly", function () {
  var c = core.generateConfig(three);
  assert.deepStrictEqual(c.errors, []);
  assert.deepStrictEqual(c.commands, [
    "AT+CMDEAR=1,15", "AT+ALLDATAMOD=1", "AT+DATAUP=0", "AT+12VT=5000", "AT+TDC=1200000",
    "AT+COMMAND1=1C!,0,2,0", "AT+COMMAND2=2C!,0,2,0", "AT+COMMAND3=3C!,2,2,0",
    "AT+COMMAND4=1D0!,0,0,0", "AT+DATACONV4=1,2+2,2+3,2+4,2",
    "AT+COMMAND5=2D0!,0,0,0", "AT+DATACONV5=1,2+2,2+3,2+4,2",
    "AT+COMMAND6=3D0!,0,0,0", "AT+DATACONV6=1,2+2,2+3,2+4,2",
    "AT+ADR=0", "AT+DR=3"
  ]);
  assert.deepStrictEqual(c.budget, { bytes: 27, limit: 242, slotsUsed: 6, slotLimit: 15 });
});

test("an old setup file naming the former built-in solyx14 (no models inside) still loads, with the same commands and config ID", function () {
  var before = core.generateConfig(three);
  var saved = core.CATALOG.solyx14; delete core.CATALOG.solyx14;          // a clean browser: no sensor types
  try {
    var legacy = core.legacyModels(three);
    assert.deepStrictEqual(Object.keys(legacy), ["solyx14"]);
    assert.deepStrictEqual(core.importModels(legacy), ["solyx14"]);
    var after = core.generateConfig(three);
    assert.deepStrictEqual(after.commands, before.commands);
    assert.strictEqual(after.configId, before.configId);
    assert.deepStrictEqual(core.legacyModels(three), {}, "nothing more to add once known");
    assert.deepStrictEqual(core.legacyModels({ sensors: [{ model: "TER12" }] }), {}, "only the former built-in");
  } finally { core.CATALOG.solyx14 = saved; }
});

test("fieldMaxText: the largest decoded value a field holds", function () {
  assert.strictEqual(core.fieldMaxText({ bytes: 2, signed: true, div: 10 }), "3,276.7");
  assert.strictEqual(core.fieldMaxText({ bytes: 2, signed: true, div: 100 }), "327.67");
  assert.strictEqual(core.fieldMaxText({ bytes: 2, signed: false, div: 1 }), "65,535");
  assert.strictEqual(core.fieldMaxText({ bytes: 4, signed: true, div: 1 }), "2,147,483,647");
});

test("push: the node's ADR reminder after AT+DR=3 is reworded plainly when ADR=0 was sent first", async function () {
  var stub = { command: function (c) { return Promise.resolve({ ok: true, reply: "", raw: [], warnings: /^AT\+DR=/.test(c) ? ["Attention:Take effect after AT+ADR=0"] : [] }); } };
  var w = await core.pushCommands(stub, ["AT+ADR=0", "AT+DR=3"]);
  assert.deepStrictEqual(w, ["Data rate: the node reminds you that automatic data rate must be off (AT+ADR=0). The app already turned it off, so there is nothing to do."]);
  w = await core.pushCommands(stub, ["AT+DR=3"]);
  assert.deepStrictEqual(w, ["AT+DR=3: Attention:Take effect after AT+ADR=0"], "kept as is when ADR=0 was not sent");
});

test("ADR=0 is sent before DR=3", function () {
  var c = core.generateConfig(three);
  assert.ok(c.commands.indexOf("AT+ADR=0") < c.commands.indexOf("AT+DR=3"));
});

test("mixed modes keep one payload in address order (sequential sensor uses aM!)", function () {
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: [
    { address: 3, model: "solyx14", mode: "sequential" },
    { address: 1, model: "solyx14", mode: "concurrent" },
    { address: 2, model: "solyx14", mode: "concurrent" }
  ] });
  assert.deepStrictEqual(c.errors, []);
  assert.deepStrictEqual(c.slots.map(function (s) { return s.command; }),
    ["1C!,0,2,0", "2C!,2,2,0", "1D0!,0,0,0", "2D0!,0,0,0", "3M!,2,1,1"]);
  assert.strictEqual(c.budget.bytes, 27);
});

test("all-sequential config has no start slots and no wait slot", function () {
  var c = core.generateConfig({ tdcMinutes: 10, warmupMs: 3000, sensors: [
    { address: 1, model: "solyx14", mode: "sequential" }, { address: 2, model: "solyx14", mode: "sequential" } ] });
  assert.deepStrictEqual(c.slots.map(function (s) { return s.command; }), ["1M!,2,1,1", "2M!,2,1,1"]);
  assert.ok(c.commands.indexOf("AT+TDC=600000") > -1);
});

test("validation: duplicate address, out-of-range address, empty list", function () {
  assert.ok(core.generateConfig({ tdcMinutes: 20, warmupMs: 0, sensors: [
    { address: 1, model: "solyx14", mode: "concurrent" }, { address: 1, model: "solyx14", mode: "concurrent" }] }).errors.length > 0);
  assert.ok(core.generateConfig({ tdcMinutes: 20, warmupMs: 0, sensors: [{ address: 10, model: "solyx14", mode: "concurrent" }] }).errors.length > 0);
  assert.ok(core.generateConfig({ tdcMinutes: 20, warmupMs: 0, sensors: [] }).errors.length > 0);
});

test("six concurrent sensors use 12 slots and 51 bytes (within limits)", function () {
  var s = [1, 2, 3, 4, 5, 6].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent" }; });
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s });
  assert.deepStrictEqual(c.errors, []);
  assert.strictEqual(c.budget.slotsUsed, 12);
  assert.strictEqual(c.budget.bytes, 51);
  assert.ok(c.commands.indexOf("AT+COMMANDC=6D0!,0,0,0") > -1, "slot 12 is named C");
});

test("generated formatter sets SENSOR_CONFIG and decodes the sample uplink", function () {
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: [
    { address: 1, model: "solyx14", mode: "concurrent" }, { address: 3, model: "solyx14", mode: "concurrent" }] });
  assert.ok(/var SENSOR_CONFIG = \[6, 0, 6, 0, 0, 0, 0, 0, 0\];/.test(c.formatter));
  var decodeUplink = new Function(c.formatter + "; return decodeUplink;")();
  var bytes = c.sampleUplink.split(" ").map(function (h) { return parseInt(h, 16); });
  assert.strictEqual(bytes.length, 3 + 16);
  var r = decodeUplink({ bytes: bytes, fPort: 2 });
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.data.SOLYX14_1_temperature_C, 20.5);
  assert.strictEqual(r.data.SOLYX14_3_dielectric_permittivity, 1.19);
  assert.strictEqual(r.data.SOLYX14_2_temperature_C, undefined);
});

test("fake node: read, diff finds the stale state, push, verify is clean", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var cfg = core.generateConfig(three);

  var before = core.diffState(await core.readNodeState(client), cfg.expected);
  var sum = core.summarize(before);
  assert.ok(sum.stale >= 6, "stale DATACONV1-3 + DATACUT1-3 expected, got " + sum.stale);
  var byLabel = {};
  before.forEach(function (r) { byLabel[r.label] = r; });
  assert.strictEqual(byLabel.ALLDATAMOD.status, "change");
  assert.strictEqual(byLabel.ADR.status, "change");
  assert.strictEqual(byLabel.DATACONV1.status, "stale");
  assert.strictEqual(byLabel.DATACUT2.status, "stale");

  var warnings = await core.pushCommands(client, cfg.commands);
  assert.deepStrictEqual(warnings, [], "no 'take effect after ADR=0' warning when ADR is set first");

  var after = core.diffState(await core.readNodeState(client), cfg.expected);
  var bad = after.filter(function (r) { return r.status !== "ok"; });
  assert.deepStrictEqual(bad, []);
});

test("fake node: DR before ADR=0 produces the Attention warning (as on the real node)", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var r = await client.command("AT+DR=3");
  assert.ok(r.ok);
  assert.ok(/Take effect after AT\+ADR=0/.test(r.warnings[0]));
});

test("PIN flow: resends the PIN after 'Incorrect password' and retries the command", async function () {
  var node = new core.FakeNode({ latency: 1, requirePin: true });
  var client = new core.AtClient(node, { timeoutMs: 2000, pin: "123456" });
  var r = await client.command("AT+TDC=?");
  assert.strictEqual(r.reply, "1200000");
});

test("PIN flow: missing PIN gives a clear error", async function () {
  var node = new core.FakeNode({ latency: 1, requirePin: true });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  await assert.rejects(function () { return client.command("AT+TDC=?"); }, /PIN/);
});

test("PIN flow: wrong PIN does not loop forever", async function () {
  var node = new core.FakeNode({ latency: 1, requirePin: true });
  var client = new core.AtClient(node, { timeoutMs: 2000, pin: "000000" });
  await assert.rejects(function () { return client.command("AT+TDC=?"); }, /incorrect password/i);
});

test("timeout is reported when the node stays silent", async function () {
  var silent = { onLine: null, write: function () { return Promise.resolve(); } };
  var client = new core.AtClient(silent, { timeoutMs: 50 });
  await assert.rejects(function () { return client.command("AT+TDC=?"); }, /Timed out/);
});

test("slot names: 10..15 are A..F", function () {
  assert.deepStrictEqual([9, 10, 11, 15].map(core.slotName), ["9", "A", "B", "F"]);
});

test("isEmptyReply recognises empty-slot replies", function () {
  ["NULL,0,0,0", "NULL", "", "0,0,0", "NULL,0,0"].forEach(function (s) { assert.ok(core.isEmptyReply(s), s); });
  ["1C!,0,2,0", "1,2+2,2+3,2+4,2", "32,2,1~32"].forEach(function (s) { assert.ok(!core.isEmptyReply(s), s); });
});

test("parseAddressList handles ranges, lists and junk", function () {
  assert.deepStrictEqual(core.parseAddressList("1-3,5"), [1, 2, 3, 5]);
  assert.deepStrictEqual(core.parseAddressList("6, 2"), [2, 6]);
  assert.deepStrictEqual(core.parseAddressList("0,7,x,9-8"), [0, 7, 8, 9]);
  assert.deepStrictEqual(core.parseAddressList("0-9").length, 10);
  assert.deepStrictEqual(core.parseAddressList("x,10"), []);
});

test("sensorsFromDetection skips address 0 (needs re-addressing); 1-9 are usable", function () {
  var id = { serial: "S" };
  var r = [0, 1, 9].map(function (a) { return { address: a, present: true, catalogModel: "solyx14", mode: "concurrent", id: id, ttt: 1, values: 3 }; });
  assert.deepStrictEqual(core.sensorsFromDetection(r).map(function (s) { return s.address; }), [1, 9]);
});

test("parseId splits the real ID reply from the bench", function () {
  var id = core.parseId("114METER   SLYX14100SX14000000530", 1);
  assert.deepStrictEqual([id.sdi12Version, id.vendor, id.model, id.firmware, id.serial], ["14", "METER", "SLYX14", "100", "SX14000000530"]);
  assert.strictEqual(core.parseId("114METER   SLYX14100SX14000000530", 2), null);
  assert.strictEqual(core.parseId("", 1), null);
});

test("detection on the fake node: concurrent, fallback, unknown model, absent", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var res = await core.detectSensors(client, [1, 2, 3, 4, 5, 6], 1000);
  var by = {};
  res.forEach(function (r) { by[r.address] = r; });

  assert.strictEqual(by[1].mode, "concurrent");
  assert.strictEqual(by[1].id.serial, "SX14000000530");
  assert.strictEqual(by[1].ttt, 1);
  assert.strictEqual(by[1].values, 3, "D0 returned three numbers even though the start reply said four");
  assert.strictEqual(by[1].declared, 4);
  assert.strictEqual(by[2].mode, "concurrent");
  assert.strictEqual(by[3].mode, "sequential", "no concurrent reply, so it falls back to aM!");
  assert.strictEqual(by[3].concurrent.ok, false);
  assert.strictEqual(by[4].present, false);
  assert.strictEqual(by[6].present, false);
  assert.strictEqual(by[5].present, true);
  assert.strictEqual(by[5].catalogModel, null, "TER12 is not in the catalog");
});

test("detected sensors generate one payload with a sequential fallback", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var res = await core.detectSensors(client, [1, 2, 3, 4, 5, 6], 1000);
  var sensors = core.sensorsFromDetection(res);
  assert.deepStrictEqual(sensors.map(function (s) { return s.address + s.mode[0]; }), ["1c", "2c", "3s"]);
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: sensors });
  assert.deepStrictEqual(c.errors, []);
  assert.deepStrictEqual(c.slots.map(function (sl) { return sl.command; }),
    ["1C!,0,2,0", "2C!,2,2,0", "1D0!,0,0,0", "2D0!,0,0,0", "3M!,2,1,1"]);
  assert.strictEqual(c.budget.bytes, 27);
  assert.deepStrictEqual(c.warnings, []);
});

test("generator uses the detected ttt for the wait", function () {
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: [
    { address: 1, model: "solyx14", mode: "concurrent", ttt: 3 }, { address: 2, model: "solyx14", mode: "concurrent", ttt: 1 }] });
  assert.strictEqual(c.slots[1].command, "2C!,4,2,0");
});

test("a value count that differs from the catalog gives a warning", function () {
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: [{ address: 1, model: "solyx14", mode: "concurrent", values: 4 }] });
  assert.ok(/returned 4 numbers/.test(c.warnings[0]));
});

test("firmware: ok, too old, and unreadable (warn only, never throws)", async function () {
  var mk = function (fw) { return new core.AtClient(new core.FakeNode({ latency: 1, firmware: fw }), { timeoutMs: 1000 }); };
  assert.deepStrictEqual((await core.readFirmware(mk("1.3.2"))).ok, true);
  assert.deepStrictEqual((await core.readFirmware(mk("1.2.9"))).ok, false);
  assert.deepStrictEqual((await core.readFirmware(mk("2.0.0"))).ok, true);
  var errNode = { onLine: null, write: function () { var s = this; setTimeout(function () { s.onLine("AT_ERROR"); }, 1); return Promise.resolve(); } };
  var r = await core.readFirmware(new core.AtClient(errNode, { timeoutMs: 1000 }));
  assert.strictEqual(r.ok, null);
  assert.strictEqual(r.version, null);
});

test("firmware read needs the PIN when the node asks for it", async function () {
  var client = new core.AtClient(new core.FakeNode({ latency: 1, requirePin: true }), { timeoutMs: 1000 });
  await assert.rejects(function () { return core.readFirmware(client); }, /PIN/);
});

test("detection stops with a clear error when the PIN is needed", async function () {
  var client = new core.AtClient(new core.FakeNode({ latency: 1, requirePin: true }), { timeoutMs: 1000 });
  await assert.rejects(function () { return core.detectSensors(client, [1], 1000); }, /PIN/);
});

var reported = false;
process.on("beforeExit", function () { if (!reported) { reported = true; queue.then(function () { console.log("\n" + passed + " passed" + (process.exitCode ? ", with failures" : "")); }); } });

test("real bench transcripts: C and M reads parse, absent address is not a sensor", async function () {
  function stub(reply) { return { command: function () { return Promise.resolve({ ok: true, reply: reply }); } }; }
  var c = await core.testRead(stub("100104\n1+1.22+18.8+16"), 1, "C", 1000);
  assert.deepStrictEqual([c.ok, c.ttt, c.declared, c.values], [true, 1, 4, 3]);
  var m = await core.testRead(stub("10014\n1\n1+1.22+18.8+16"), 1, "M", 1000);
  assert.deepStrictEqual([m.ok, m.ttt, m.declared, m.values], [true, 1, 4, 3]);
  var p = await core.probeAddress(stub(""), 7, 1000, 1000);
  assert.strictEqual(p.present, false);
});

test("LoRa debug lines are not mistaken for a reply", async function () {
  var t = new core.FakeNode({ latency: 0 });
  var client = new core.AtClient(t, { timeoutMs: 1000 });
  var orig = t.write.bind(t);
  t.write = function (text) { var r = orig(text); t._emit(["RX on freq 923.300 MHz at DR 8", "rxTimeout"]); return r; };
  var r = await client.command("AT+VER=?");
  assert.ok(!/rxTimeout|RX on/.test(r.reply), r.reply);
});

test("readdressSensor moves a sensor from 0 to a free address and verifies the serial", async function () {
  var node = new core.FakeNode({ latency: 0, newSensorAt0: true });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var res = await core.readdressSensor(client, 0, 4, 1000, 1000);
  assert.strictEqual(res.ok, true, res.note);
  assert.strictEqual(res.serial, "SX14000000999");
  assert.strictEqual(res.stillAtOld, false);
  assert.ok(node.sensors[4] && !node.sensors[0]);
  var id = core.parseId((await client.command("AT+CFGDEV=4I!,0")).reply, 4);
  assert.strictEqual(id.serial, "SX14000000999");
});

test("readdressSensor refuses an address that is in use or a missing sensor", async function () {
  var node = new core.FakeNode({ latency: 0, newSensorAt0: true });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var busy = await core.readdressSensor(client, 0, 1, 1000, 1000);
  assert.strictEqual(busy.ok, false); assert.ok(/already answers/.test(busy.note));
  var none = await core.readdressSensor(client, 6, 4, 1000, 1000);
  assert.strictEqual(none.ok, false); assert.ok(/Nothing answered/.test(none.note));
  assert.strictEqual((await core.readdressSensor(client, 0, 10, 1000, 1000)).ok, false);
});

test("every received line is logged untrimmed, including blank ones and debug lines", async function () {
  var logged = [];
  var t = new core.FakeNode({ latency: 0 });
  var client = new core.AtClient(t, { timeoutMs: 1000, log: function (d, s) { logged.push(d + " " + s); } });
  t._emit(["RX on freq 923.300 MHz at DR 8", "", "rxTimeout", "  padded reply  "]);
  await core.sleep(60);
  assert.deepStrictEqual(logged, ["< RX on freq 923.300 MHz at DR 8", "< (blank line)", "< rxTimeout", "<   padded reply  "]);
});

test("readdressSensor fast path: skips the first identify and the free check, and the old-address check", async function () {
  var node = new core.FakeNode({ latency: 0, newSensorAt0: true });
  var sent = [];
  var client = new core.AtClient(node, { timeoutMs: 1000, log: function (d, s) { if (d === ">") { sent.push(s); } } });
  var id0 = core.parseId((await client.command("AT+CFGDEV=0I!,0")).reply, 0);
  sent.length = 0;
  var res = await core.readdressSensor(client, 0, 6, 1000, 1000, { before: id0, skipFreeCheck: true, checkOld: false });
  assert.strictEqual(res.ok, true, res.note);
  assert.deepStrictEqual(sent, ["AT+CFGDEV=0A6!,0", "AT+CFGDEV=6I!,0"]);
  assert.strictEqual(res.id.serial, "SX14000000999");
});

test("a closed connection fails the command in flight and later ones, and detection does not hide it", async function () {
  var node = new core.FakeNode({ latency: 50 });
  var client = new core.AtClient(node, { timeoutMs: 2000 });
  var p = client.command("AT+VER=?");
  client.markClosed("link lost");
  await assert.rejects(p, /link lost|Not connected/);
  await assert.rejects(client.command("AT+VER=?"), /Not connected/);
  await assert.rejects(core.probeAddress(client, 3, 500, 500), /Not connected/);
  await assert.rejects(core.readdressSensor(client, 0, 4, 500, 500), /Not connected/);
});

test("a write error (Bluetooth gone) is reported, not treated as 'no sensor'", async function () {
  var t = { onLine: null, write: function () { return Promise.reject(new Error("Not connected: Bluetooth is disconnected.")); } };
  var client = new core.AtClient(t, { timeoutMs: 500 });
  await assert.rejects(core.probeAddress(client, 2, 500, 500), /Bluetooth is disconnected/);
});

test("readFirmware waits longer for the first reply and retries once after a timeout", async function () {
  var calls = [];
  var logged = [];
  var client = { log: function (d, s) { logged.push(s); }, command: function (cmd, ms) {
    calls.push(ms);
    return calls.length === 1 ? Promise.reject(new Error("Timed out waiting for reply to " + cmd)) : Promise.resolve({ ok: true, reply: "US915 v1.3.2", raw: [] });
  } };
  var fw = await core.readFirmware(client);
  assert.strictEqual(fw.version, "1.3.2");
  assert.deepStrictEqual(calls, [10000, 10000]);
  assert.ok(logged.some(function (s) { return /Timed out/.test(s); }), "the swallowed timeout must be logged");
});

test("unlock sends the PIN first and reports accepted / rejected / no PIN", async function () {
  var node = new core.FakeNode({ latency: 0, requirePin: true });
  var sent = [];
  var client = new core.AtClient(node, { timeoutMs: 1000, pin: "999999", log: function (d, s) { if (d === ">") { sent.push(s); } } });
  var bad = await client.unlock();
  assert.strictEqual(bad.ok, false);
  client.setOptions({ pin: "123456" });
  var good = await client.unlock();
  assert.strictEqual(good.ok, true);
  assert.deepStrictEqual(sent, ["(PIN)", "(PIN)"]);
  var r = await client.command("AT+VER=?");
  assert.ok(/1\.3\.2/.test(r.reply));
  var none = await new core.AtClient(new core.FakeNode({ latency: 0 }), { timeoutMs: 1000 }).unlock();
  assert.strictEqual(none.ok, null);
});

test("readdressSensor can reset a sensor to the factory address 0", async function () {
  var node = new core.FakeNode({ latency: 0 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var res = await core.readdressSensor(client, 2, 0, 1000, 1000);
  assert.strictEqual(res.ok, true, res.note);
  assert.ok(node.sensors[0] && !node.sensors[2]);
  assert.strictEqual((await core.readdressSensor(client, 1, 0, 1000, 1000)).ok, false, "0 is now taken");
});

function runFormatter(text, bytes) {
  var decode = new Function(text + "\nreturn decodeUplink;")();
  return decode({ bytes: bytes, fPort: 2 });
}
function hexBytes(h) { return h.split(" ").map(function (x) { return parseInt(x, 16); }); }

test("Solyx 14 catalog entry derives the bench-verified DATACONV and 8 bytes from its fields", function () {
  assert.strictEqual(core.CATALOG.solyx14.dataconv, "1,2+2,2+3,2+4,2");
  assert.strictEqual(core.CATALOG.solyx14.bytes, 8);
  assert.deepStrictEqual(core.CATALOG.solyx14.returns, ["dielectric_permittivity", "temperature_C", "bulk_EC_uS_cm"]);
});

test("parseValues reads numbers and their decimals", function () {
  var v = core.parseValues("5+1812+21.3-2.05", 5);
  assert.deepStrictEqual(v.map(function (x) { return [x.value, x.decimals]; }), [[1812, 0], [21.3, 1], [-2.05, 2]]);
});

test("learn: a TER12-like sensor becomes a model, config and formatter decode its real reading", async function () {
  var node = new core.FakeNode({ latency: 0 });
  var client = new core.AtClient(node, { timeoutMs: 1000 });
  var det = await core.probeAddress(client, 5, 1000, 1000);
  assert.strictEqual(det.catalogModel, null);
  var d = core.proposeModel(det);
  assert.strictEqual(d.key, "TER12");
  assert.deepStrictEqual(d.fields.map(function (f) { return [f.div, f.bytes, f.signed]; }), [[1, 2, true], [10, 2, true], [1, 2, true]]);
  d.fields[0].name = "VWC_raw"; d.fields[1].name = "temperature_C"; d.fields[2].name = "bulk_EC_uS_cm";
  d.prefix = "TEROS12";
  assert.deepStrictEqual(core.checkModel(d).errors, []);
  var key = core.registerModel(d);
  assert.strictEqual(core.findCatalogModel("TER12"), "TER12");
  assert.strictEqual(core.CATALOG[key].dataconv, "1,2+2,2+3,2");

  var profile = { tdcMinutes: 20, warmupMs: 5000, sensors: [
    { address: 1, model: "solyx14", mode: "concurrent" },
    { address: 5, model: key, mode: "concurrent" }] };
  var g = core.generateConfig(profile);
  assert.deepStrictEqual(g.errors, []);
  assert.ok(g.commands.indexOf("AT+DATACONV4=1,2+2,2+3,2") > -1, g.commands.join("\n"));
  assert.strictEqual(g.budget.bytes, 3 + 8 + 6);
  assert.ok(/var SENSOR_CONFIG = \[6, 0, 0, 0, 7, 0, 0, 0, 0\];/.test(g.formatter), "solyx = added type 6, TER12 = added type 7");
  assert.deepStrictEqual(g.formatterInfo.added.map(function (a) { return a.number + ":" + a.model; }), ["6:solyx14", "7:TER12"]);
  var out = runFormatter(g.formatter, hexBytes(g.sampleUplink));
  assert.strictEqual(out.data.TEROS12_5_VWC_raw, 1812);
  assert.strictEqual(out.data.TEROS12_5_temperature_C, 21.3);
  assert.strictEqual(out.data.TEROS12_5_bulk_EC_uS_cm, 2);
  assert.strictEqual(out.data.SOLYX14_1_temperature_C, 20.5);
  assert.deepStrictEqual(out.warnings, []);
});

test("learn: negative readings, range checks, bad names and too many values are caught", function () {
  var d = core.proposeModel({ address: 2, id: { model: "X1", vendor: "ACME" }, ttt: 1, mode: "sequential", data: "2-12.5+70000+3" });
  assert.strictEqual(d.fields[1].bytes, 4, "70000 needs 4 bytes");
  d.fields[1].bytes = 2;
  d.fields[0].signed = false;
  d.fields[2].name = "value1";
  var e = core.checkModel(d).errors.join(" | ");
  assert.ok(/does not fit/.test(e) && /negative/.test(e) && /used twice/.test(e), e);
  var many = core.proposeModel({ address: 1, id: { model: "M6", vendor: "V" }, ttt: 1, mode: "concurrent", data: "1+1+2+3+4+5+6" });
  assert.ok(/at most 5/.test(core.checkModel(many).errors.join(" ")));
  var t = core.proposeModel({ address: 1, id: { model: "T", vendor: "V" }, ttt: 1, mode: "concurrent", data: "1-3.2" });
  t.fields[0].name = "temp";
  var k = core.registerModel(t);
  var g = core.generateFormatter([{ address: 1, model: k, mode: "concurrent" }]);
  var out = runFormatter(g, [0x0E, 0x2E, 0x01].concat(hexBytes(core.encodeValues(core.CATALOG[k], [-3.2]))));
  assert.strictEqual(out.data.temp, -3.2);
});

test("learn: a second reading with different decimals is flagged", function () {
  var d = core.proposeModel({ address: 1, id: { model: "Q", vendor: "V" }, ttt: 1, mode: "concurrent", data: "1+1.22+18.9" });
  assert.deepStrictEqual(core.addReading(d, "1+1.25+19.0"), []);
  var n = core.addReading(d, "1+1.3+19.0");
  assert.strictEqual(n.length, 1);
  assert.ok(/decimals/.test(n[0]));
});

test("learned models export and import; built-ins are never overwritten", function () {
  var exp = core.exportModels(["TER12", "solyx14"]);
  assert.deepStrictEqual(Object.keys(exp), ["TER12"]);
  delete core.CATALOG.TER12;
  assert.deepStrictEqual(core.importModels(exp), ["TER12"]);
  assert.strictEqual(core.CATALOG.TER12.dataconv, "1,2+2,2+3,2");
  assert.deepStrictEqual(core.importModels({ solyx14: { fields: [] } }), []);
  assert.strictEqual(core.CATALOG.solyx14.bytes, 8);
});

test("export: CSV has one row per sensor with offsets; sheet lists sensors, layout and commands", function () {
  var p = { tdcMinutes: 20, warmupMs: 5000, sensors: [
    { address: 2, model: "solyx14", mode: "concurrent", serial: "SX14000000367", ttt: 1, values: 3 },
    { address: 1, model: "solyx14", mode: "sequential", serial: "SX14000000530", ttt: 1, values: 3 }] };
  var g = core.generateConfig(p);
  var node = { name: "Creek-03", id: "A840410000000000", site: "Plot, \"B\"", firmware: "1.3.2", date: "2026-11-18 13:30" };
  var csv = core.deploymentCsv(p, g, node).trim().split("\r\n");
  assert.strictEqual(csv.length, 3);
  assert.ok(/^node_name,dev_eui,site,/.test(csv[0]));
  assert.ok(csv[1].indexOf('Creek-03,A840410000000000,"Plot, ""B""",1.3.2') === 0, csv[1]);
  assert.ok(/,1,solyx14,METER Solyx 14,SX14000000530,M!,1,3,"1,2\+2,2\+3,2\+4,2",3,8,/.test(csv[1]), csv[1]);
  assert.ok(/,2,solyx14,.*,11,8,/.test(csv[2]), csv[2]);
  assert.strictEqual(g.configId, core.configId(g.commands));
  var lay = core.payloadLayout(p.sensors);
  assert.deepStrictEqual(lay.filter(function (r) { return r.address === 2; }).map(function (r) { return r.offset; }), [11, 13, 15, 17]);
  assert.strictEqual(lay[2].key, "SOLYX14_1_dielectric_permittivity");
  var sheet = core.deploymentSheet(p, g, node);
  assert.ok(sheet.indexOf("SX14000000367") > -1 && sheet.indexOf("AT+DR=3") > -1 && sheet.indexOf("Plot, &quot;B&quot;") > -1);
  assert.ok(sheet.indexOf("SOLYX14_2_temperature_C") > -1);
  assert.ok(/<title>Creek-03 deployment record<\/title>/.test(sheet) && /<h1>Creek-03<\/h1>/.test(sheet));
  assert.ok(sheet.indexOf("Appendix: Things Stack formatter") > -1 && sheet.indexOf("function decodeUplink(input)") > sheet.indexOf("Appendix"));
});

test("node formatter = the master with only SENSOR_CONFIG changed (plus added types); master code is untouched", function () {
  var fs2 = require("fs");
  var master = fs2.readFileSync(__dirname + "/src/formatter-master.js", "utf8");
  var g = core.generateConfig(three);
  var text = g.formatter;
  // Every master line except SENSOR_CONFIG survives in order.
  var lines = master.split("\n").filter(function (l) { return !/^var SENSOR_CONFIG/.test(l) && !/sensorData\.BatV = /.test(l); });
  var pos = 0;
  lines.forEach(function (l) { var i = text.indexOf(l, pos); assert.ok(i >= 0, "missing master line: " + l); pos = i + l.length; });
  assert.deepStrictEqual(g.formatterInfo.changes.length, 3);
  assert.ok(g.formatterInfo.changes.some(function (c) { return /BatV/.test(c); }));
  assert.ok(/\[4, 4, 4, 0, 0, 0, 0, 0, 0\] -> \[6, 6, 6, 0, 0, 0, 0, 0, 0\]/.test(g.formatterInfo.changes[0]));
  // Added type 6 decodes exactly like the table-driven type 6 used before (battery compared with the flag cleared).
  var old = fs2.readFileSync(__dirname + "/../fixtures/formatter-table-driven.js", "utf8").replace(/var SENSOR_CONFIG = \[[^\]]*\];/, "var SENSOR_CONFIG = [6, 6, 6, 0, 0, 0, 0, 0, 0];");
  var flagged = runFormatter(text, [0x8E, 0x2E, 0x01]);
  assert.strictEqual(flagged.data.BatV, 3.63, "interrupt bit masked");
  for (var k = 0; k < 500; k++) {
    var by = []; var len = 3 + Math.floor(Math.random() * 30);
    for (var i = 0; i < len; i++) { by.push(Math.random() < 0.3 ? 0 : Math.floor(Math.random() * 256)); }
    by[0] = by[0] & 0x7F;
    if (by.length < 27) {   // too short for these three sensors: no values, rather than guessing whose bytes they are (2026-12-22)
      var short = runFormatter(text, by);
      assert.deepStrictEqual(Object.keys(short.data).filter(function (k) { return k !== "BatV" && k !== "status"; }), []);
      assert.ok(/Payload is \d+ bytes, expected 27\. No sensor values decoded/.test(short.warnings[0]), short.warnings[0]);
      continue;
    }
    assert.strictEqual(JSON.stringify(runFormatter(text, by)), JSON.stringify(runFormatter(old, by)));
  }
});

test("a learned model identical to a master type reuses that number; 1- and 3-byte fields get the helper", function () {
  var d = core.proposeModel({ address: 2, id: { model: "TER12X", vendor: "METER" }, ttt: 1, mode: "concurrent", data: "2+0.312+21.3+150" });
  d.key = "TEROS12_SAME"; d.prefix = "TEROS12";
  d.fields[0].name = "VWC_m3_m3"; d.fields[0].signed = false;
  d.fields[1].name = "temperature_C";
  d.fields[2].name = "bulk_EC_uS_cm"; d.fields[2].signed = false; d.fields[2].div = 1;
  var k = core.registerModel(d);
  var f = core.buildFormatter([{ address: 2, model: k, mode: "concurrent" }]);
  assert.deepStrictEqual(f.config, [0, 2, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepStrictEqual(f.added, []);
  var e = core.proposeModel({ address: 1, id: { model: "ODD", vendor: "V" }, ttt: 1, mode: "concurrent", data: "1-5+70000" });
  e.key = "ODD"; e.fields[0].name = "a"; e.fields[0].bytes = 1; e.fields[1].name = "b"; e.fields[1].bytes = 3; e.fields[1].signed = false;
  var k2 = core.registerModel(e);
  var f2 = core.buildFormatter([{ address: 1, model: k2, mode: "concurrent" }]);
  assert.ok(/readField\(dataBytes, ptr, 1, true\)/.test(f2.text) && /function readField/.test(f2.text));
  var out = runFormatter(f2.text, [0x0E, 0x2E, 0x01].concat(hexBytes(core.encodeValues(core.CATALOG[k2], [-5, 70000]))));
  assert.strictEqual(out.data.a, -5); assert.strictEqual(out.data.b, 70000);
});

test("quick readdress trusts the sensor's reply; a wrong reply is reported", async function () {
  var node = new core.FakeNode({ latency: 0, newSensorAt0: true });
  var sent = [];
  var client = new core.AtClient(node, { timeoutMs: 1000, log: function (d, s) { if (d === ">") { sent.push(s); } } });
  var res = await core.readdressSensor(client, 0, 4, 1000, 1000, { skipFreeCheck: true, checkOld: false, verify: false });
  assert.strictEqual(res.ok, true, res.note);
  assert.strictEqual(res.quick, true);
  assert.deepStrictEqual(sent, ["AT+CFGDEV=0I!,0", "AT+CFGDEV=0A4!,0"]);
  assert.strictEqual(res.id.address, 4);
  node.sensors[0] = { id: "014METER   SLYX14100SX1", c: null, m: null, data: "" };
  var bad = await core.readdressSensor(client, 0, 1, 1000, 1000, { skipFreeCheck: true, checkOld: false, verify: false });
  assert.strictEqual(bad.ok, false);
  assert.ok(/instead of its new address/.test(bad.note));
});

test("quick detection identifies only and assumes catalog defaults", async function () {
  var node = new core.FakeNode({ latency: 0 });
  var sent = [];
  var client = new core.AtClient(node, { timeoutMs: 1000, log: function (d, s) { if (d === ">") { sent.push(s); } } });
  var saved = core.CATALOG.TER12; delete core.CATALOG.TER12;   // an earlier test learned it
  var res = await core.detectSensors(client, [1, 4, 5], 1000, null, 1000, true);
  if (saved) { core.CATALOG.TER12 = saved; }
  assert.ok(sent.every(function (s) { return /I!,0$/.test(s); }), sent.join(" "));
  assert.deepStrictEqual(res.map(function (r) { return [r.present, r.catalogModel, r.mode]; }), [[true, "solyx14", "concurrent"], [false, undefined, undefined], [true, null, null]]);
  assert.strictEqual(core.sensorsFromDetection(res).length, 1);
});

test("hand-made and edited models: padding fields, copies of built-ins, no sensor needed", function () {
  var d = core.blankDraft();
  d.key = "HAND1"; d.idModel = "HAND1"; d.prefix = "HAND";
  d.fields.push({ pad: true, bytes: 2, seen: [] });
  assert.deepStrictEqual(core.checkModel(d).errors, []);
  var k = core.registerModel(d);
  assert.strictEqual(core.CATALOG[k].dataconv, "1,2+2,2");
  assert.deepStrictEqual(core.CATALOG[k].returns, ["value1"]);
  assert.ok(/by hand/.test(core.CATALOG[k].learnedFrom.serial));
  var e = core.draftFromModel(k, false);
  assert.strictEqual(e.editing, true);
  e.fields[0].name = "renamed";
  core.registerModel(e);
  assert.deepStrictEqual(core.CATALOG[k].returns, ["renamed"]);
  assert.ok(core.CATALOG[k].edited);
  var cp = core.draftFromModel("solyx14", true);
  assert.strictEqual(cp.key, "SOLYX14_COPY");
  assert.strictEqual(cp.fields[3].pad, true);
  var c = core.checkModel(cp);
  assert.deepStrictEqual(c.errors, []);
  assert.ok(c.warnings.some(function (w) { return /No ID model/.test(w); }));
  delete core.CATALOG[k];
});

// ---- Radio status lines (bench v1.3.2): the node prints these around every uplink, in the middle of any reply ----

test("radio status lines are recognized; sensor replies and command output are not", function () {
  ["***** UpLinkCounter= 12 *****", "TX on freq 904.700 MHz at DR 3", "txDone", "RX on freq 923.300 MHz at DR 8", "rxTimeout"]
    .forEach(function (l) { assert.ok(core.isRadioNoise(l), l); });
  ["1200000", "1+1.19+20.5+16", "100104", "1", "114METER   SLYX14100SX14000000530", "Stop Tx events when read sensor data",
    "Start Tx events", "Attention:Take effect after AT+ADR=0", "US915 v1.3.2"]
    .forEach(function (l) { assert.ok(!core.isRadioNoise(l), l); });
});

test("radio lines before every reply: settings value, identify and C! test are unaffected", async function () {
  var node = new core.FakeNode({ latency: 1, radioNoiseEvery: 1 });
  var client = new core.AtClient(node, { timeoutMs: 2000 });
  var r = await client.command("AT+TDC=?");
  assert.strictEqual(r.reply, "1200000");
  var res = await core.probeAddress(client, 1, 2000, 2000);
  assert.strictEqual(res.present, true);
  assert.strictEqual(res.id.serial, "SX14000000530");
  assert.strictEqual(res.mode, "concurrent");
  assert.strictEqual(res.values, 3);
  var q = await core.identifyAddress(client, 2, 2000);
  assert.strictEqual(q.present, true);
});

test("radio lines every few replies: push then verify is still all green", async function () {
  var node = new core.FakeNode({ latency: 1, radioNoiseEvery: 3 });
  var client = new core.AtClient(node, { timeoutMs: 2000 });
  var c = core.generateConfig(three);
  await core.pushCommands(client, c.commands);
  var s = core.summarize(core.diffState(await core.readNodeState(client), c.expected));
  assert.deepStrictEqual(s, { ok: 51, change: 0, new: 0, stale: 0 });
  assert.ok(node.uplinks > 10);
});

test("fake node answers like the real one: version text, empty slots, blank line before OK", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var lines = [];
  var client = new core.AtClient(node, { timeoutMs: 1000, log: function (dir, l) { if (dir === "<") { lines.push(l); } } });
  var v = await core.readFirmware(client);
  assert.strictEqual(v.text, "US915 v1.3.2");
  assert.strictEqual(v.version, "1.3.2");
  assert.ok(lines.indexOf("(blank line)") >= 0);
  assert.strictEqual((await client.command("AT+DATACONV9=?")).reply, "0,0");
  assert.strictEqual((await client.command("AT+DATACUT9=?")).reply, "0,0,0");
});

// ---- Wider net: the master formatter covers addresses 1-9; slots (15) are the other limit ----

test("the address limit follows the master formatter's SENSOR_CONFIG (1-9)", function () {
  assert.strictEqual(core.maxAddress(), 9);
});

test("nine sensors at addresses 1-9: all sequential fits (9 slots, 75 bytes), with the 55-byte storage warning", function () {
  var s = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (a) { return { address: a, model: "solyx14", mode: "sequential" }; });
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s });
  assert.deepStrictEqual(c.errors, []);
  assert.deepStrictEqual(c.budget, { bytes: 75, limit: 242, slotsUsed: 9, slotLimit: 15 });
  assert.ok(c.warnings.some(function (w) { return /55 bytes/.test(w); }));
  assert.ok(/var SENSOR_CONFIG = \[6, 6, 6, 6, 6, 6, 6, 6, 6\];/.test(c.formatter));
  // The formatter decodes all nine, address 9 included.
  var bytes = [0x0E, 0x2E, 0x01];
  for (var i = 0; i < 9; i++) { bytes.push(0x00, 0x77, 0x00, 0xCD, 0x00, 0x10, 0x00, 0x00); }
  var out = runFormatter(c.formatter, bytes);
  assert.deepStrictEqual(out.warnings, []);
  assert.strictEqual(out.data.SOLYX14_9_temperature_C, 20.5);
  assert.strictEqual(out.data.SOLYX14_1_dielectric_permittivity, 1.19);
});

test("slots are the limit for concurrent sensors: 7 fit (14 slots), 8 do not (16); mixed 6 C! + 3 M! fits (15)", function () {
  function cfg(modes) { return core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: modes.map(function (m, i) { return { address: i + 1, model: "solyx14", mode: m }; }) }); }
  var c7 = cfg(["concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent"]);
  assert.deepStrictEqual(c7.errors, []);
  assert.strictEqual(c7.budget.slotsUsed, 14);
  var c8 = cfg(["concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent"]);
  assert.ok(c8.errors.some(function (e) { return /16 command slots/.test(e); }), JSON.stringify(c8.errors));
  var mixed = cfg(["concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "concurrent", "sequential", "sequential", "sequential"]);
  assert.deepStrictEqual(mixed.errors, []);
  assert.strictEqual(mixed.budget.slotsUsed, 15);
});

test("up to 6 Solyx sensors stay within the 55-byte stored record: no storage warning", function () {
  var s = [1, 2, 3, 4, 5, 6].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent" }; });
  var c = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s });
  assert.strictEqual(c.budget.bytes, 51);
  assert.ok(!c.warnings.some(function (w) { return /55 bytes/.test(w); }));
});

// ---- Read-mode suggestion when concurrent sensors need more than 15 slots ----

test("9 concurrent sensors: suggestion keeps 6 concurrent (slowest first), switches 3 to M!, fits 15 slots", function () {
  var s = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent", ttt: 1 }; });
  s[7].ttt = 30;   // address 8 is slow: it should stay concurrent
  s[8].ttt = 5;    // address 9 too
  var g = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s });
  assert.ok(g.errors.some(function (e) { return /18 command slots/.test(e); }));
  var sg = g.suggestion;
  assert.ok(sg, "suggestion offered");
  assert.deepStrictEqual(sg.concurrent, [1, 2, 3, 4, 8, 9]);
  assert.deepStrictEqual(sg.sequential, [5, 6, 7]);
  assert.deepStrictEqual(sg.changed, [5, 6, 7]);
  assert.strictEqual(sg.slots, 15);
  assert.strictEqual(sg.waitS, 31 + 3 * 2);
  assert.ok(/switch addresses 5, 6, 7 to one at a time \(M!\)/.test(sg.text), sg.text);
  // Applying it gives a valid config.
  s.forEach(function (x) { x.mode = sg.modes[x.address]; });
  var g2 = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s });
  assert.deepStrictEqual(g2.errors, []);
  assert.strictEqual(g2.budget.slotsUsed, 15);
});

test("suggestion never makes a sequential sensor concurrent, and is absent when the slots fit", function () {
  var s = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent" }; });
  s[0].mode = "sequential";   // e.g. C! did not work on this one
  var sg = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: s }).suggestion;
  assert.strictEqual(sg.modes[1], "sequential");
  assert.strictEqual(sg.concurrent.length, 6);
  assert.strictEqual(sg.slots, 15);
  var ok = [1, 2, 3].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent" }; });
  assert.strictEqual(core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: ok }).suggestion, undefined);
  assert.strictEqual(core.suggestModes(ok), null);
});

// ---- Stored records (AT+PLDTA) and the practice button press ----

test("parseStoredRecords reads the bench output: bare slot line, full record, wrapped tail", function () {
  var text = ["Stop Tx events when read sensor data", "0001",
    "0002-0004 2026/11/17 21:31:45 27 0e 2e 01 00 7b 00 bd 00 10 00 00 00 6c 00 be 00 00 00 00 00 6f 00 be 00 00 00 00",
    "0005-0008 2026/11/17 21:40:00 51 0e 2e 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
    "00 7b 00 bd 00 10 00 00 00 6c 00 be 00 00 00 00 00 6f 00 be 00 00",
    "Start Tx events", "OK"].join("\n");
  var r = core.parseStoredRecords(text);
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual([r[0].first, r[0].last, r[0].len, r[0].bytes.length, r[0].time], [2, 4, 27, 27, "2026/11/17 21:31:45"]);
  assert.strictEqual(r[0].bytes[3] * 256 + r[0].bytes[4], 0x7b);
  assert.deepStrictEqual([r[1].len, r[1].bytes.length], [51, 51]);
});

test("parseStoredRecords reads the 2026-12-01 bench output: dates without leading zeros, a break inside a hex byte", function () {
  var text = ["Stop Tx events when read sensor data",
    "0001-0002 2026/12/1 22:29:28 19 0e 1c 01 00 65 00 c2 00 00 00 00 00 6d 00 c1 00 00 00 00 ",
    "0003-0004 2026/12/1 22:35:42 19 0e 22 01 00 66 00 c2 00 00 00 00 00 6d 00 c1 00 00 00 00 ",
    "0005-0006 2026/12/1 22:55:42 19 0",
    "e 1c 01 00 66 00 c2 00 00 00 00 00 6d 00 c2 00 00 00 00 ",
    "0007-0008 2026/12/1 23:09:43 19 0e 1c 01 00 64 00 be 00 00 00 00 00 6d 00 c2 00 00 00 00 ",
    "0009-0010 2026/12/1 23:13:21 19 0e 1c 01 00 66 00 c2 00 00 00 00 00 6d 00 c2 00 00 00 00 ",
    "Start Tx events", "", "OK"].join("\n");
  var r = core.parseStoredRecords(text);
  assert.strictEqual(r.length, 5);
  assert.deepStrictEqual(r.map(function (x) { return x.bytes.length; }), [19, 19, 19, 19, 19]);
  assert.deepStrictEqual(r[2].bytes.slice(0, 3), [0x0e, 0x1c, 0x01], "the byte cut in two at the line end");
  assert.strictEqual(r[4].time, "2026/12/01 23:13:21");
  assert.deepStrictEqual([r[4].first, r[4].last], [9, 10]);
  // a cut anywhere else: inside the slot, the date, the time and the length
  var flat = "0009-0010 2026/12/1 23:13:21 19 0e 1c 01 00 66 00 c2 00 00 00 00 00 6d 00 c2 00 00 00 00";
  [6, 16, 18, 25, 30].forEach(function (at) {
    var rr = core.parseStoredRecords(flat.slice(0, at) + "\n" + flat.slice(at));
    assert.strictEqual(rr.length, 1, "cut at " + at);
    assert.deepStrictEqual([rr[0].first, rr[0].time, rr[0].len, rr[0].bytes.length], [9, "2026/12/01 23:13:21", 19, 19], "cut at " + at);
  });
});

test("AT_BUSY_ERROR: the command is sent again until the node is free (bench: it answers that while sending a reading)", async function () {
  var node = new core.FakeNode({ latency: 1, busyAfterPress: 4000 });
  var logs = [];
  var client = new core.AtClient(node, { timeoutMs: 3000, log: function (d, t) { logs.push(d + " " + t); } });
  node.pressButton();
  var r = await client.command("AT+PLDTA=10,0");
  assert.strictEqual(r.ok, true);
  assert.ok(logs.some(function (l) { return /node is busy/.test(l); }), "busy noted in the log");
  assert.ok(core.parseStoredRecords(r.raw.join("\n")).length >= 1);
});

test("radio lines while a command waits restart its timeout (bench: a reply ~10 s late during the node's own uplink)", async function () {
  var lines = [];
  var t = { onLine: null, write: function (txt) {
    var self = this;
    [[600, "***** UpLinkCounter= 29 *****"], [1200, "TX on freq 904.700 MHz at DR 3"], [1800, "0"], [1810, ""], [1820, "OK"]].forEach(function (p) {
      setTimeout(function () { self.onLine(p[1]); }, p[0]);
    });
    return Promise.resolve();
  } };
  var client = new core.AtClient(t, { timeoutMs: 1000 });
  var r = await client.command("AT+DATAUP=?");
  assert.strictEqual(r.reply, "0");
});

test("the fake node prints stored records like the real one (dates without zeros, a break every 256 characters)", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 2000 });
  await core.pushCommands(client, core.generateConfig(three).commands);
  for (var k = 0; k < 4; k++) { node.pressButton(); }
  var r = await client.command("AT+PLDTA=12,0");
  assert.ok(r.raw.some(function (l) { return !/^(\d{4}|Stop|Start|OK)/.test(l) && /^[0-9a-f]/.test(l); }), "some line is the tail of a broken one");
  var recs = core.parseStoredRecords(r.raw.join("\n"));
  assert.ok(recs.length >= 3);
  recs.forEach(function (x) { if (x.len) { assert.strictEqual(x.bytes.length, 27); } });
});

test("practice button press: the fake node packs its own slots; after a push the record decodes to the sensor values", async function () {
  var node = new core.FakeNode({ latency: 1 });
  var client = new core.AtClient(node, { timeoutMs: 2000 });
  var stale = node.uplinkPayload();
  assert.strictEqual(stale.length, 3, "before cleanup ALLDATAMOD=0: nothing captured");
  var c = core.generateConfig(three);
  await core.pushCommands(client, c.commands);
  node.pressButton();
  var r = await client.command("AT+PLDTA=10,0");
  var recs = core.parseStoredRecords(r.reply);
  var last = recs[recs.length - 1];
  assert.strictEqual(last.len, 27);
  assert.strictEqual(last.bytes.length, 27);
  var out = runFormatter(c.formatter, last.bytes);
  assert.strictEqual(out.data.SOLYX14_1_dielectric_permittivity, 1.19);
  assert.strictEqual(out.data.SOLYX14_2_temperature_C, 20.8);
  assert.strictEqual(out.data.SOLYX14_3_temperature_C, 20.5, "M!-only sensor 3 is still read through its D0 slot in the fake");
});

test("practice button press: a negative reading is stored as two's complement", function () {
  var node = new core.FakeNode({ latency: 1 });
  node.state.ALLDATAMOD = "1";
  node.state.COMMAND = { "1": "1D0!,0,0,0" }; node.state.DATACONV = { "1": "1,2+2,2" }; node.state.DATACUT = {};
  node.sensors[1].data = "+1.19-3.5";
  var b = node.uplinkPayload();
  assert.deepStrictEqual(b.slice(3), [0x00, 0x77, 0xFF, 0xDD]);
});

test("PIN answered with AT_ERROR (node already unlocked, bench 2026-12-01): unlock carries on at once", async function () {
  var node = new core.FakeNode({ latency: 1, requirePin: true });
  var client = new core.AtClient(node, { timeoutMs: 2000, pin: "123456" });
  var u1 = await client.unlock();
  assert.strictEqual(u1.ok, true);
  assert.strictEqual(u1.note, "PIN accepted.");
  var t0 = Date.now();
  var u2 = await client.unlock(4000);
  assert.strictEqual(u2.ok, true);
  assert.strictEqual(u2.note, "The node was already unlocked.");
  assert.ok(Date.now() - t0 < 1000, "no 4 s wait");
  assert.strictEqual((await client.command("AT+TDC=?")).reply, "1200000");
});

// Bench 2026-12-02: a node that stops answering (busy, hung, restarting) or a garbled identify reply is not "no sensor".
function stubClient(answers) {
  return { sent: [], command: async function (cmd) {
    this.sent.push(cmd);
    var a = answers[cmd];
    if (a === "TIMEOUT") { throw new Error("Timed out waiting for reply to " + cmd); }
    return { ok: true, reply: a === undefined ? "" : a, raw: [], lines: [] };
  } };
}

test("scan: a timeout is 'no answer', not an empty address; a garbled identify is flagged, not dropped", async function () {
  var c = stubClient({ "AT+CFGDEV=1I!,0": "", "AT+CFGDEV=2I!,0": "TIMEOUT", "AT+CFGDEV=3I!,0": "24METER   SLYX14100SX14000000530" });
  var full = await core.detectSensors(c, [1, 2, 3], 1000, null, 1000, false);
  assert.deepStrictEqual(full.map(function (r) { return [r.address, r.present, !!r.noAnswer, r.garbled || null]; }),
    [[1, false, false, null], [2, false, true, null], [3, false, false, "24METER   SLYX14100SX14000000530"]]);
  var quick = await core.detectSensors(c, [2, 3], 1000, null, 1000, true);
  assert.ok(quick[0].noAnswer && !quick[0].present);
  assert.ok(quick[1].garbled && !quick[1].present);
});

test("scan: a C! test that times out does not make the sensor 'M! only' (and M! is not tried)", async function () {
  var c = stubClient({ "AT+CFGDEV=2I!,0": "214METER   SLYX14100SX14000000530", "AT+CFGDEV=2C!,3,1": "TIMEOUT", "AT+CFGDEV=2M!,3,1": "20013\n2+1.00+19.0+0" });
  var r = await core.probeAddress(c, 2, 1000, 1000);
  assert.strictEqual(r.present, true);
  assert.strictEqual(r.noAnswer, true);
  assert.strictEqual(r.mode, null);
  assert.ok(c.sent.indexOf("AT+CFGDEV=2M!,3,1") < 0, "M! not tried after the node went quiet");
  assert.strictEqual(core.sensorsFromDetection([r]).length, 0, "not added");
});

test("re-address: a free-address check that times out stops the change instead of assuming the address is free", async function () {
  var c = stubClient({ "AT+CFGDEV=0I!,0": "014METER   SLYX14100SX14000000999", "AT+CFGDEV=4I!,0": "TIMEOUT" });
  var r = await core.readdressSensor(c, 0, 4, 1000, 1000, {});
  assert.strictEqual(r.ok, false);
  assert.ok(/didn't answer in time/.test(r.note), r.note);
  assert.ok(c.sent.indexOf("AT+CFGDEV=0A4!,0") < 0, "no address change sent");
});

// ---- Fixes of 2026-12-22 ----
// A node whose first command is answered late, after the client gave up on it.
function lateNode(delay, opts) {
  var node = new core.FakeNode(Object.assign({ latency: 1 }, opts || {})), write = node.write.bind(node), first = true;
  node.write = function (t) {
    if (!first) { return write(t); }
    first = false; setTimeout(function () { write(t); }, delay); return Promise.resolve();
  };
  return node;
}

test("a late reply is not taken for the answer to the next command", async function () {
  var logs = [];
  var c = new core.AtClient(lateNode(150), { timeoutMs: 60, lateMs: 1000, log: function (d, t) { logs.push(t); } });
  await assert.rejects(c.command("AT+VER=?"), /Timed out/);
  assert.strictEqual((await c.command("AT+TDC=?")).reply, "1200000");
  assert.ok(logs.some(function (l) { return /late answer to AT\+VER=\?/.test(l); }));
  c = new core.AtClient(lateNode(150), { timeoutMs: 60, lateMs: 1000 });
  var scan = await core.detectSensors(c, [1, 2, 3, 4], 60, null, 60, true);
  assert.deepStrictEqual(scan.map(function (r) { return [r.present, !!r.noAnswer, !!r.garbled]; }),
    [[false, true, false], [true, false, false], [true, false, false], [false, false, false]]);
});

test("waiting for a late reply ends after a while, at once when the link closes, and forgetLate skips it", async function () {
  var sent = [], t = { write: function (x) { sent.push(x.trim()); return Promise.resolve(); } };
  var c = new core.AtClient(t, { timeoutMs: 30, lateMs: 120 });
  await assert.rejects(c.command("AT+A=?"), /Timed out/);
  var t0 = Date.now(); await assert.rejects(c.command("AT+B=?"), /Timed out/);
  assert.ok(Date.now() - t0 >= 110, "waited for the late reply first");
  c.forgetLate(); t0 = Date.now(); await assert.rejects(c.command("AT+C=?"), /Timed out/);
  assert.ok(Date.now() - t0 < 100, "no wait after forgetLate");
  var p = c.command("AT+D=?"); setTimeout(function () { c.markClosed(); }, 20);
  await assert.rejects(p, /connection was closed|Not connected/);
  assert.ok(sent.indexOf("AT+D=?") < 0, "not sent once the link is gone");
});

test("a PIN typed as a command is masked everywhere", async function () {
  var logs = [], log = function (d, t) { logs.push(t); };
  var c = new core.AtClient(new core.FakeNode({ latency: 1, requirePin: true }), { timeoutMs: 500, log: log });
  assert.strictEqual((await c.command("123456")).ok, true);
  var echo = { write: function () { setTimeout(function () { echo.onLine("ABC123"); echo.onLine("Incorrect Password"); }, 1); return Promise.resolve(); } };
  var bad = new core.AtClient(echo, { timeoutMs: 200, log: log });
  assert.strictEqual((await bad.command("ABC123")).ok, false);
  var mute = new core.AtClient({ write: function () { return Promise.resolve(); } }, { timeoutMs: 20, lateMs: 0, log: log });
  await assert.rejects(mute.command("ZZ9999"), function (e) { return !/ZZ9999/.test(e.message); });
  assert.ok(!/123456|ABC123|ZZ9999/.test(logs.join("\n")), logs.join("\n"));
  assert.ok(!core.looksLikePin("ATZ") && !core.looksLikePin("AT+VER=?") && core.looksLikePin("ATLAS1"));
});

test("sampling interval: 1 to 35791 minutes", function () {
  var errs = function (m) { return core.generateConfig(Object.assign({}, three, { tdcMinutes: m })).errors; };
  [0, 0.01, 0.99, 35792, NaN].forEach(function (m) { assert.ok(/Sampling interval must be 1 to 35791/.test(errs(m).join()), String(m)); });
  [1, 20, 35791].forEach(function (m) { assert.deepStrictEqual(errs(m), []); });
  assert.ok(35791 * 60000 < Math.pow(2, 31));
});

test("a label with a line break or */ can't break the decoder", function () {
  ["Soil\nprobe", "Probe */ v2", "a\u2028b"].forEach(function (label) {
    core.importModels({ LBL: { label: label, idModel: "LBL", ttt: 1, prefix: "LBL", fields: [{ name: "a", bytes: 2, signed: true, div: 1 }], learnedFrom: { serial: "S\n1", date: "x" } } });
    var g = core.generateConfig({ tdcMinutes: 20, warmupMs: 5000, sensors: [{ address: 1, model: "LBL", mode: "concurrent" }] });
    assert.strictEqual(runFormatter(g.formatter, [0x0E, 0x2E, 1, 0, 7]).data.a, 7, JSON.stringify(label));
  });
  delete core.CATALOG.LBL;
});

test("import refuses models that would send or decode garbage, and says why; key order doesn't make a model different", function () {
  var mk = function (f, ttt) { return { label: "b", idModel: "B", ttt: ttt === undefined ? 1 : ttt, prefix: "B", fields: [Object.assign({ name: "a", bytes: 2, signed: true, div: 1 }, f)] }; };
  [[mk({ bytes: "2" }), /1-4 bytes/], [mk({ bytes: 5 }), /1-4 bytes/], [mk({ div: 0 }), /divisor/], [mk({ div: "x" }), /divisor/], [mk({ name: 3 }), /no name/], [mk({}, -1), /ttt/], [{ fields: [] }, /no fields/]].forEach(function (c) {
    assert.ok(c[1].test(core.badModel("B", c[0])), core.badModel("B", c[0]));
    assert.deepStrictEqual(core.importModels({ B: c[0] }), []);
  });
  ["odd name", ""].forEach(function (n) { assert.strictEqual(core.badModel("B", mk({ name: n })), null, "force-saved models still load"); });
  assert.strictEqual(core.badModel("B", JSON.parse(JSON.stringify(mk({}, NaN)))), null, "force-saved with a blank ttt");
  assert.ok(core.sameModel("B", mk({}), { fields: [{ div: 1, signed: true, bytes: 2, name: "a" }], prefix: "B" }));
  assert.ok(!core.sameModel("B", mk({}), mk({ div: 10 })));
});

test("a stored record cut at 55 bytes: only complete values are shown, nothing invented", function () {
  var sensors = [1, 2, 3, 4, 5, 6, 7].map(function (a) { return { address: a, model: "solyx14", mode: "concurrent" }; });
  var prof = { tdcMinutes: 20, warmupMs: 5000, sensors: sensors }, g = core.generateConfig(prof);
  assert.strictEqual(g.budget.bytes, 59);
  var full = g.sampleUplink.trim().split(/\s+/).map(function (x) { return parseInt(x, 16); });
  var all = core.decodeRecord(prof, g, full), cut = core.decodeRecord(prof, g, full.slice(0, 55));
  assert.ok(!all.partial && cut.partial && !cut.error);
  Object.keys(cut.data).forEach(function (k) { assert.strictEqual(cut.data[k], all.data[k], k); });
  assert.ok(cut.data.SOLYX14_7_temperature_C !== undefined || cut.data[Object.keys(all.data).filter(function (k) { return /_7_/.test(k); })[1]] !== undefined, "the part of sensor 7 that is there");
  assert.strictEqual(Object.keys(all.data).length - Object.keys(cut.data).length, 1, "only sensor 7's last value is missing");
  assert.deepStrictEqual(cut.zero, []);
  var z = full.slice(); for (var i = 11; i < 19; i++) { z[i] = 0; }
  assert.deepStrictEqual(core.decodeRecord(prof, g, z).zero, [2], "an all-zero sensor is still found");
});

test("practice types are marked, stay marked through a file, and are dropped for a real node", function () {
  var d = core.proposeModel({ address: 5, id: { model: "PRAC", vendor: "V" }, ttt: 1, mode: "concurrent", data: "5+1+2" });
  d.key = "PRAC"; d.fields[0].name = "a"; d.fields[1].name = "b"; d.practice = true;
  core.registerModel(d);
  assert.strictEqual(core.exportModels(["PRAC"]).PRAC.practice, true);
  core.importModels(JSON.parse(JSON.stringify(core.exportModels(["PRAC"]))));
  assert.deepStrictEqual(core.dropPracticeModels(), ["PRAC"]);
  assert.ok(!core.CATALOG.PRAC && core.CATALOG.solyx14);
});
