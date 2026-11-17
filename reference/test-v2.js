// Run: node test-v2.js
var fs = require("fs");
var assert = require("assert");

var src = fs.readFileSync(__dirname + "/ttn-formatter-solyx3.js", "utf8");
var decodeUplink = new Function(src + "; return decodeUplink;")();

function hex(s) { return s.replace(/\s+/g, "").match(/../g).map(function (h) { return parseInt(h, 16); }); }
var passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("PASS  " + name); }
  catch (e) { console.log("FAIL  " + name + "\n      " + e.message); process.exitCode = 1; }
}

var REAL_GOOD = "0e2e01 0077 00cd 0010 0000  006c 00d0 0000 0000  0070 00cd 0000 0000";
var REAL_ZERO = "0e2e01" + "00".repeat(24);
var REAL_51 = "0e2e01" + "00".repeat(24) + "0077 00cd 0010 0000  006c 00d0 0000 0000  0070 00cd 0000 0000";

test("REAL good record: expected fields, no VWC output", function () {
  var r = decodeUplink({ bytes: hex(REAL_GOOD), fPort: 2 });
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.data, {
    BatV: 3.63, status: 1,
    SOLYX14_1_dielectric_permittivity: 1.19, SOLYX14_1_temperature_C: 20.5, SOLYX14_1_bulk_EC_uS_cm: 16,
    SOLYX14_2_dielectric_permittivity: 1.08, SOLYX14_2_temperature_C: 20.8, SOLYX14_2_bulk_EC_uS_cm: 0,
    SOLYX14_3_dielectric_permittivity: 1.12, SOLYX14_3_temperature_C: 20.5, SOLYX14_3_bulk_EC_uS_cm: 0
  });
});

test("REAL all-zero record: warnings raised", function () {
  var r = decodeUplink({ bytes: hex(REAL_ZERO), fPort: 2 });
  assert.ok(r.warnings.some(function (w) { return /ALL sensors returned zero/.test(w); }));
});

test("REAL 51-byte record: length-mismatch warning", function () {
  var r = decodeUplink({ bytes: hex(REAL_51), fPort: 2 });
  assert.ok(r.warnings.some(function (w) { return /longer than expected/.test(w); }));
});

test("datalog FPort 3: one 27-byte record with timestamp", function () {
  var rec = [0x68, 0x25, 0x3b, 0x6e, 27].concat(hex(REAL_GOOD));
  var r = decodeUplink({ bytes: rec, fPort: 3 });
  assert.strictEqual(r.data.record_01.timestamp_unix, 0x68253b6e);
  assert.strictEqual(r.data.record_01.SOLYX14_2_temperature_C, 20.8);
});

test("FPort 5 status", function () {
  var r = decodeUplink({ bytes: hex("17 0100 02 02 0b45"), fPort: 5 });
  assert.strictEqual(r.data.FREQUENCY_BAND, "US915");
  assert.strictEqual(r.data.BAT, 2.885);
});

console.log("\n" + passed + " passed" + (process.exitCode ? ", with failures" : ""));
