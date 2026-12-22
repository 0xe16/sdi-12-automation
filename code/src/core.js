// ==== CORE START ====
// Pure logic: no DOM. Works in the browser and in Node (tests).

var SLOT_COUNT = 15;          // AT+COMMAND1..F
var MAX_PAYLOAD_DR3 = 242;    // US915 DR3 (SF7BW125) application payload limit
var HEADER_BYTES = 3;         // battery (2) + payload version (1)

// Sensor catalog: starts empty (decided 2026-12-04: no built-in sensor types, a clean slate). Every type is
// learned from a reading, made by hand, or brought in by a setup file, and the browser remembers learned types.
var CATALOG = {};

// The bench-verified Solyx 14 layout (with its padding slot), kept for the tests and to read setup files saved
// before 2026-12-04 (see legacyModels). The pages never load it into the catalog.
var EXAMPLE_MODELS = {
  solyx14: {
    label: "METER Solyx 14",
    verified: true,
    idModel: "SLYX14",
    ttt: 1,                          // seconds, from the aC!/aM! start reply on real sensors
    formatterType: 6,                // built-in type in the Things Stack formatter's SENSOR_TYPES
    prefix: "SOLYX14",
    // Payload fields in order. The 4th 2-byte slot is padding: the sensor returns three numbers.
    fields: [
      { name: "dielectric_permittivity", bytes: 2, signed: false, div: 100 },
      { name: "temperature_C", bytes: 2, signed: true, div: 10 },
      { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 },
      { pad: true, bytes: 2 }
    ],
    sample: [1.19, 20.5, 16]
  }
};

var DATACONV_MAX_PAIRS = 5;          // AT+DATACONVx takes up to 5 number,bytes pairs

// Derived values every model needs: DATACONV string, byte count, value names, sample bytes.
function normalizeModel(m) {
  m.dataconv = m.fields.map(function (f, i) { return (i + 1) + "," + f.bytes; }).join("+");
  m.bytes = m.fields.reduce(function (n, f) { return n + f.bytes; }, 0);
  m.returns = m.fields.filter(function (f) { return !f.pad; }).map(function (f) { return f.name; });
  m.sampleHex = encodeValues(m, m.sample || []);
  return m;
}

// Encode decimal values the way DATACONV does (decimal point dropped = value * div), big-endian.
// Negative values are written as two's complement (assumed: not yet seen on a real node).
function encodeValues(m, values) {
  var out = [], vi = 0;
  m.fields.forEach(function (f) {
    var raw = 0;
    if (!f.pad) { raw = Math.round((values[vi] || 0) * (f.div || 1)); vi++; }
    if (raw < 0) { raw += Math.pow(2, 8 * f.bytes); }
    for (var b = f.bytes - 1; b >= 0; b--) { out.push(Math.floor(raw / Math.pow(256, b)) % 256); }
  });
  return out.map(function (x) { return ("0" + x.toString(16).toUpperCase()).slice(-2); }).join(" ");
}

function useExampleModels() {
  Object.keys(EXAMPLE_MODELS).forEach(function (k) { CATALOG[k] = normalizeModel(JSON.parse(JSON.stringify(EXAMPLE_MODELS[k]))); });
}

// Setup files saved before 2026-12-04 name the old built-in Solyx 14 ("solyx14") without carrying its layout.
// Returns that layout, in the setup-file models format, for each such sensor the file and the catalog lack,
// so those files still load (decided 2026-12-04). Same fields and padding, so the same commands and config ID.
function legacyModels(c) {
  var out = {};
  ((c && c.sensors) || []).forEach(function (s) {
    var k = s.model, m = EXAMPLE_MODELS[k];
    if (!m || CATALOG[k] || (c.models && c.models[k])) { return; }
    out[k] = { label: m.label, idModel: m.idModel, vendor: "METER", ttt: m.ttt, prefix: m.prefix,
               fields: JSON.parse(JSON.stringify(m.fields)), sample: m.sample.slice() };
  });
  return out;
}

// ---- Learning a new sensor model from a real reading ----------------------------------

// Numbers in an SDI-12 data line, with their printed decimals: "5+1812+21.3-2" -> [+1812, +21.3, -2].
function parseValues(line, address) {
  var s = (line || "").trim();
  if (address !== undefined && s.charAt(0) === String(address)) { s = s.slice(1); }
  var m = s.match(/[+-][0-9]*\.?[0-9]+/g) || [];
  return m.map(function (t) {
    var dot = t.indexOf(".");
    return { text: t, value: parseFloat(t), decimals: dot < 0 ? 0 : t.length - dot - 1 };
  });
}

function rangeFits(scaled, bytes, signed) {
  var max = signed ? Math.pow(2, 8 * bytes - 1) - 1 : Math.pow(2, 8 * bytes) - 1;
  var min = signed ? -Math.pow(2, 8 * bytes - 1) : 0;
  return scaled >= min && scaled <= max;
}

// Largest value a field can hold once decoded (e.g. 2 bytes, signed, divisor 10 -> 3276.7), as plain text.
function fieldMaxText(f) {
  var b = f.bytes || 2, max = f.signed ? Math.pow(2, 8 * b - 1) - 1 : Math.pow(2, 8 * b) - 1, div = f.div || 1;
  var dec = Math.max(0, Math.round(Math.log10(div)));
  return (max / div).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function modelKeyFrom(idModel) {
  var k = String(idModel || "SENSOR").toUpperCase().replace(/[^A-Z0-9]/g, "_").replace(/^([0-9])/, "S$1");
  return k || "SENSOR";
}

// Draft model from a detection result (probeAddress output). The user names the fields and confirms.
function proposeModel(det) {
  var vals = parseValues(det.data || "", det.address);
  var key = modelKeyFrom(det.id.model);
  return {
    key: key, label: (det.id.vendor + " " + det.id.model).trim(), idModel: det.id.model, vendor: det.id.vendor,
    prefix: key, ttt: det.ttt, mode: det.mode, serial: det.id.serial, address: det.address, data: det.data || "",
    fields: vals.map(function (v, i) {
      var div = Math.pow(10, v.decimals);
      var scaled = Math.abs(Math.round(v.value * div));
      return {
        // 2 bytes when ten times this reading still fits, else 4. The guided naming step asks whether a reading
        // could ever go above the 2-byte limit and switches to 4 on yes (decided 2026-12-04).
        name: "value" + (i + 1), bytes: rangeFits(scaled * 10, 2, true) ? 2 : 4, signed: true, div: div,
        decimals: v.decimals, seen: [v.value]
      };
    })
  };
}

// Compare another reading with the draft: same count and decimals, widen the seen ranges.
function addReading(draft, line) {
  var vals = parseValues(line, draft.address), notes = [];
  if (vals.length !== draft.fields.length) { notes.push("This reading has " + vals.length + " numbers, the first had " + draft.fields.length + "."); }
  vals.forEach(function (v, i) {
    var f = draft.fields[i];
    if (!f) { return; }
    f.seen.push(v.value);
    if (v.decimals !== f.decimals) {
      notes.push(f.name + ": printed with " + v.decimals + " decimals this time, " + f.decimals + " before. DATACONV drops the decimal point, so a varying number of decimals scales the value wrongly.");
    }
  });
  return notes;
}

var NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Errors block saving; warnings are shown.
function checkModel(draft) {
  var errors = [], warnings = [], names = {};
  if (!NAME_RE.test(draft.key || "")) { errors.push("Model key must be letters, digits and _ (not starting with a digit)."); }
  if (!NAME_RE.test(draft.prefix || "")) { errors.push("Field prefix must be letters, digits and _."); }
  if (!draft.fields.length) { errors.push("The reading had no numbers."); }
  if (draft.fields.length > DATACONV_MAX_PAIRS) { errors.push("The sensor returns " + draft.fields.length + " numbers; one DATACONV slot holds at most " + DATACONV_MAX_PAIRS + ". Sensors with more values are not supported yet."); }
  draft.fields.forEach(function (f) {
    if (f.pad) { return; }
    if (!NAME_RE.test(f.name || "")) { errors.push("Field name '" + f.name + "' must be letters, digits and _."); }
    if (names[f.name]) { errors.push("Field name '" + f.name + "' is used twice."); }
    names[f.name] = true;
    if (!(f.bytes >= 1 && f.bytes <= 4)) { errors.push(f.name + ": bytes must be 1-4."); }
    if (!(f.div >= 1) || Math.log10(f.div) % 1 !== 0) { errors.push(f.name + ": divisor must be 1, 10, 100, ..."); }
    (f.seen || []).forEach(function (v) {
      var scaled = Math.round(v * f.div);
      if (!rangeFits(scaled, f.bytes, f.signed)) { errors.push(f.name + ": the reading " + v + " does not fit in " + f.bytes + (f.signed ? " signed" : " unsigned") + " bytes with divisor " + f.div + "."); }
      else if (!rangeFits(scaled * 4, f.bytes, f.signed)) { warnings.push(f.name + ": " + v + " is within 4x of the largest value " + f.bytes + " bytes can hold. Consider more bytes."); }
      if (v < 0 && !f.signed) { errors.push(f.name + ": a negative reading needs signed."); }
    });
  });
  if (!draft.idModel) { warnings.push("No ID model: sensors of this model will not be recognized automatically (you can still pick it by hand in the sensor table)."); }
  if (!(draft.ttt >= 0)) { errors.push("ttt (seconds until data is ready) must be 0 or more."); }
  var used = Object.keys(CATALOG).filter(function (k) { return k === draft.key && !CATALOG[k].learned; });
  if (used.length) { errors.push("Model key " + draft.key + " is a built-in model."); }
  return { errors: errors, warnings: warnings };
}

// Turn a confirmed draft into a catalog entry and register it.
function registerModel(draft) {
  var m = {
    label: draft.label, verified: true, learned: true, idModel: draft.idModel, vendor: draft.vendor,
    ttt: draft.ttt, formatterType: draft.key, prefix: draft.prefix,
    fields: draft.fields.map(function (f) { return f.pad ? { pad: true, bytes: f.bytes } : { name: f.name, bytes: f.bytes, signed: !!f.signed, div: f.div }; }),
    sample: draft.fields.filter(function (f) { return !f.pad; }).map(function (f) { return f.seen && f.seen.length ? f.seen[f.seen.length - 1] : 0; }),
    learnedFrom: draft.learnedFrom || (draft.serial ? { serial: draft.serial, data: draft.data, date: new Date().toISOString().slice(0, 10) }
                                                     : { serial: "(entered by hand)", data: "", date: new Date().toISOString().slice(0, 10) }),
    edited: draft.editing ? new Date().toISOString().slice(0, 10) : undefined,
    forced: draft.forced || undefined,
    practice: draft.practice || undefined   // learned from the practice node: never kept in the browser
  };
  CATALOG[draft.key] = normalizeModel(m);
  return draft.key;
}

// Editable draft from an existing model (edit a learned one, or copy a built-in one).
function draftFromModel(key, copy) {
  var m = CATALOG[key];
  var nk = copy ? (key.toUpperCase() + "_COPY").replace(/[^A-Za-z0-9_]/g, "_") : key;
  return {
    key: nk, label: m.label + (copy ? " (copy)" : ""), idModel: copy ? "" : m.idModel, vendor: m.vendor || "", prefix: m.prefix, ttt: m.ttt, practice: m.practice,
    mode: "concurrent", data: "", editing: !copy, manual: true, originalKey: copy ? null : key, learnedFrom: copy ? null : m.learnedFrom,
    fields: m.fields.map(function (f, i) {
      return { name: f.pad ? "pad" + (i + 1) : f.name, pad: !!f.pad, bytes: f.bytes, signed: !!f.signed, div: f.div || 1,
               decimals: Math.round(Math.log10(f.div || 1)), seen: [] };
    })
  };
}

// Blank draft for a model typed in by hand (no sensor needed).
function blankDraft() {
  return { key: "NEW_SENSOR", label: "New sensor", idModel: "", vendor: "", prefix: "NEW", ttt: 1, mode: "concurrent", data: "", manual: true,
           fields: [{ name: "value1", bytes: 2, signed: true, div: 1, decimals: 0, seen: [] }] };
}

// Learned models as plain data (for profiles and browser storage) and back.
function exportModels(keys) {
  var out = {};
  keys.forEach(function (k) {
    var m = CATALOG[k];
    if (m && m.learned) {
      out[k] = { label: m.label, idModel: m.idModel, vendor: m.vendor, ttt: m.ttt, prefix: m.prefix, fields: m.fields, sample: m.sample, learnedFrom: m.learnedFrom, edited: m.edited, forced: m.forced, practice: m.practice };
    }
  });
  return out;
}
// What makes a model from a file unusable (it would send broken commands or decode wrongly), or null. Force-saved
// models may still carry other problems (an odd or empty field name, a blank ttt), so only what breaks the output is refused.
function badModel(k, m) {
  if (!NAME_RE.test(k)) { return "its key must be letters, digits and _"; }
  if (!m || !Array.isArray(m.fields) || !m.fields.length) { return "it has no fields"; }
  if (m.ttt !== undefined && m.ttt !== null && (typeof m.ttt !== "number" || !(m.ttt >= 0))) { return "its ttt (seconds until data is ready) must be 0 or more"; }
  for (var i = 0; i < m.fields.length; i++) {
    var f = m.fields[i] || {};
    if ([1, 2, 3, 4].indexOf(f.bytes) < 0) { return "field " + (i + 1) + " must use 1-4 bytes"; }
    if (f.pad) { continue; }
    if (typeof f.name !== "string") { return "field " + (i + 1) + " has no name"; }
    if (f.div !== undefined && (typeof f.div !== "number" || !(f.div >= 1) || !isFinite(f.div))) { return "field " + (i + 1) + " has a bad divisor"; }
  }
  return null;
}
// Do two models send and decode the same way? (whatever the order of the keys in the file)
function sameModel(k, a, b) {
  var flat = function (m) { return JSON.stringify([m.prefix || k, m.fields.map(function (f) { return f.pad ? ["pad", f.bytes] : [f.name, f.bytes, !!f.signed, f.div || 1]; })]); };
  return flat(a) === flat(b);
}
function importModels(obj) {
  var added = [];
  Object.keys(obj || {}).forEach(function (k) {
    if (CATALOG[k] && !CATALOG[k].learned) { return; }          // never overwrite a built-in model
    var m = obj[k];
    if (badModel(k, m)) { return; }
    CATALOG[k] = normalizeModel({ label: String(m.label || k), verified: true, learned: true, idModel: m.idModel, vendor: m.vendor, ttt: m.ttt,
      formatterType: k, prefix: m.prefix || k, fields: m.fields, sample: m.sample || [], learnedFrom: m.learnedFrom, edited: m.edited, forced: m.forced, practice: m.practice });
    added.push(k);
  });
  return added;
}

// Forget the types learned from the practice node (a real node is about to be used). Returns their keys.
function dropPracticeModels() {
  return Object.keys(CATALOG).filter(function (k) { return CATALOG[k].practice; }).map(function (k) { delete CATALOG[k]; return k; });
}

var FORMATTER_TEMPLATE = "";  // set by the page (or by tests) before generating

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// Highest SDI-12 address a node config can use: one per SENSOR_CONFIG entry in the master formatter
// (address n = entry n). The master covers 1-9; the tool follows whatever the master defines.
function maxAddress() {
  var m = /var SENSOR_CONFIG = \[([^\]]*)\];/.exec(FORMATTER_TEMPLATE || "");
  return m ? m[1].split(",").length : 9;
}

// The manual says the node stores at most 55 bytes of each record (AT+PLDTA); untested on v1.3.2.
var STORED_RECORD_MAX = 55;

// ---- Generator ----------------------------------------------------------------

var MIN_INTERVAL_MIN = 1, MAX_INTERVAL_MIN = 35791;   // the maximum is what a signed 32-bit AT+TDC (ms) can hold
function validateProfile(profile) {
  var errors = [];
  var seen = {};
  if (!profile.sensors || profile.sensors.length === 0) { errors.push("Add at least one sensor."); }
  (profile.sensors || []).forEach(function (s) {
    if (!(s.address >= 1 && s.address <= maxAddress()) || s.address % 1 !== 0) {
      errors.push("Address " + s.address + " is outside 1-" + maxAddress() + " (the master formatter covers addresses 1-" + maxAddress() + ").");
    }
    if (seen[s.address]) { errors.push("Address " + s.address + " is used twice."); }
    seen[s.address] = true;
    if (!CATALOG[s.model]) { errors.push("Unknown sensor model " + s.model + "."); }
    if (s.mode !== "concurrent" && s.mode !== "sequential") { errors.push("Address " + s.address + ": unknown read mode."); }
    if (s.ttt !== undefined && s.ttt !== null && !(s.ttt >= 0)) { errors.push("Address " + s.address + ": ttt must be 0 or more."); }
  });
  if (!(profile.tdcMinutes >= MIN_INTERVAL_MIN && profile.tdcMinutes <= MAX_INTERVAL_MIN)) { errors.push("Sampling interval must be " + MIN_INTERVAL_MIN + " to " + MAX_INTERVAL_MIN + " minutes."); }
  if (!(profile.warmupMs >= 0)) { errors.push("12 V warm-up must be 0 or more."); }
  return errors;
}

// Slot layout: all aC! starts first, then one slot per sensor in address order
// (aD0! read for concurrent sensors, aM! for sequential ones). Payload order = address order.
function sensorTtt(s) {
  return (s.ttt !== undefined && s.ttt !== null) ? s.ttt : CATALOG[s.model].ttt;
}

function buildSlots(sensors) {
  var sorted = sensors.slice().sort(function (a, b) { return a.address - b.address; });
  var conc = sorted.filter(function (s) { return s.mode === "concurrent"; });
  var slots = [];
  var maxWait = 0;
  conc.forEach(function (s) { maxWait = Math.max(maxWait, Math.ceil(sensorTtt(s)) + 1); });

  conc.forEach(function (s, i) {
    var wait = (i === conc.length - 1) ? maxWait : 0;
    slots.push({ command: s.address + "C!," + wait + ",2,0", dataconv: null, address: s.address, role: "start" });
  });
  sorted.forEach(function (s) {
    var cat = CATALOG[s.model];
    if (s.mode === "concurrent") {
      slots.push({ command: s.address + "D0!,0,0,0", dataconv: cat.dataconv, address: s.address, role: "read" });
    } else {
      slots.push({ command: s.address + "M!," + (Math.ceil(sensorTtt(s)) + 1) + ",1,1", dataconv: cat.dataconv, address: s.address, role: "measure" });
    }
  });
  return slots;
}

// When concurrent sensors need more slots than the node has (2 each vs 1 for sequential), suggest which to keep
// concurrent: as many as fit (15 - number of sensors), longest ttt first (they save the most time), ties by address.
// Only sensors currently set to concurrent are candidates: a sequential one may not support C!.
// Returns null when nothing needs to change, else { modes: {address: mode}, concurrent, sequential, changed, slots, waitS, text }.
function suggestModes(sensors) {
  if (buildSlots(sensors).length <= SLOT_COUNT) { return null; }
  var room = SLOT_COUNT - sensors.length;   // how many can be concurrent
  if (room < 0) { return null; }             // too many sensors even at one slot each
  var cands = sensors.filter(function (s) { return s.mode === "concurrent"; }).slice()
    .sort(function (a, b) { return (sensorTtt(b) - sensorTtt(a)) || (a.address - b.address); });
  var keep = {};
  cands.slice(0, room).forEach(function (s) { keep[s.address] = true; });
  var modes = {}, conc = [], seq = [], changed = [];
  sensors.forEach(function (s) {
    var m = keep[s.address] ? "concurrent" : "sequential";
    modes[s.address] = m;
    (m === "concurrent" ? conc : seq).push(s.address);
    if (m !== s.mode) { changed.push(s.address); }
  });
  var num = function (a, b) { return a - b; };
  conc.sort(num); seq.sort(num); changed.sort(num);
  var after = sensors.map(function (s) { return { address: s.address, model: s.model, mode: modes[s.address], ttt: s.ttt }; });
  var waitS = 0, concWait = 0;
  after.forEach(function (s) {
    if (s.mode === "concurrent") { concWait = Math.max(concWait, Math.ceil(sensorTtt(s)) + 1); }
    else { waitS += Math.ceil(sensorTtt(s)) + 1; }
  });
  waitS += concWait;
  var slots = buildSlots(after).length;
  return {
    modes: modes, concurrent: conc, sequential: seq, changed: changed, slots: slots, waitS: waitS,
    text: "Only " + room + " of these sensors can be read at the same time (C!): each one needs 2 of the node's " + SLOT_COUNT +
      " command slots. Suggested: switch address" + (changed.length > 1 ? "es " : " ") + changed.join(", ") + " to one at a time (M!)" +
      (conc.length ? " and keep " + conc.join(", ") + " at the same time (C!), slowest sensors first" : "") +
      ". That uses " + slots + " slots, and the sensors take about " + waitS + " s to read each time."
  };
}

function generateConfig(profile) {
  var errors = validateProfile(profile);
  var warnings = [];
  if (errors.length > 0) { return { errors: errors, warnings: warnings }; }

  var slots = buildSlots(profile.sensors);
  var suggestion = null;
  if (slots.length > SLOT_COUNT) {
    errors.push("This needs " + slots.length + " command slots but the node has " + SLOT_COUNT + ".");
    suggestion = suggestModes(profile.sensors);
  }
  var bytes = HEADER_BYTES;
  profile.sensors.forEach(function (s) { bytes += CATALOG[s.model].bytes; });
  if (bytes > MAX_PAYLOAD_DR3) {
    errors.push("Payload would be " + bytes + " bytes; the DR3 limit is " + MAX_PAYLOAD_DR3 + ".");
  }
  if (errors.length > 0) { return { errors: errors, warnings: warnings, suggestion: suggestion }; }

  if (bytes > STORED_RECORD_MAX) {
    warnings.push("Payload is " + bytes + " bytes. The manual says the node stores only the first " + STORED_RECORD_MAX + " bytes of each record, so the stored-record check (AT+PLDTA) cannot confirm the whole payload; check its length in The Things Stack Live data instead.");
  }
  profile.sensors.forEach(function (s) {
    if (!CATALOG[s.model].verified) { warnings.push("Address " + s.address + ": " + CATALOG[s.model].label + " is not bench-verified."); }
    var expectedValues = CATALOG[s.model].returns.length;
    if (s.values !== undefined && s.values !== null && s.values !== expectedValues) {
      warnings.push("Address " + s.address + ": the sensor returned " + s.values + " numbers but the catalog expects " + expectedValues + ". Check the value packing before trusting the decoder.");
    }
  });

  var fmt;
  var tdcMs = Math.round(profile.tdcMinutes * 60000);
  var settings = {
    ALLDATAMOD: "1", DATAUP: "0", "12VT": String(profile.warmupMs), TDC: String(tdcMs), ADR: "0", DR: "3"
  };

  // Order matters: clear first, ADR=0 before DR=3 (DR only takes effect once ADR is off).
  var commands = ["AT+CMDEAR=1," + SLOT_COUNT];
  commands.push("AT+ALLDATAMOD=" + settings.ALLDATAMOD);
  commands.push("AT+DATAUP=" + settings.DATAUP);
  commands.push("AT+12VT=" + settings["12VT"]);
  commands.push("AT+TDC=" + settings.TDC);
  slots.forEach(function (sl, i) {
    commands.push("AT+COMMAND" + slotName(i + 1) + "=" + sl.command);
    if (sl.dataconv) { commands.push("AT+DATACONV" + slotName(i + 1) + "=" + sl.dataconv); }
  });
  commands.push("AT+ADR=" + settings.ADR);
  commands.push("AT+DR=" + settings.DR);

  var expectedSlots = [];
  for (var n = 1; n <= SLOT_COUNT; n++) {
    var sl = slots[n - 1];
    expectedSlots.push({ n: n, command: sl ? sl.command : null, dataconv: sl ? sl.dataconv : null });
  }

  return {
    errors: errors,
    warnings: warnings,
    slots: slots,
    commands: commands,
    expected: { settings: settings, slots: expectedSlots },
    budget: { bytes: bytes, limit: MAX_PAYLOAD_DR3, slotsUsed: slots.length, slotLimit: SLOT_COUNT },
    configId: configId(commands),
    formatter: (fmt = buildFormatter(profile.sensors)).text,
    formatterInfo: fmt,
    sampleUplink: sampleUplink(profile.sensors)
  };
}

// The node names slots 1-9 then A-F (AT+COMMAND1 ... AT+COMMANDF).
function slotName(n) { return n <= 9 ? String(n) : String.fromCharCode(55 + n); }

function sampleUplink(sensors) {
  var parts = ["0E 2E 01"];
  var byAddr = {};
  sensors.forEach(function (s) { byAddr[s.address] = s; });
  for (var a = 1; a <= maxAddress(); a++) { if (byAddr[a]) { parts.push(CATALOG[byAddr[a].model].sampleHex); } }
  return parts.join(" ");
}

// ---- Things Stack formatter: the lab's master formatter with the smallest edits a node needs ----
// The master (FORMATTER_TEMPLATE) is used as-is. Per node the tool changes the SENSOR_CONFIG line and,
// only for sensor models the master does not decode, adds a type in the same style as the existing ones.

// What the master's built-in types decode (must match its parseSpecificSensor), for matching models to them.
var MASTER_TYPES = {
  1: { prefix: "HYDROS21", fields: [{ name: "depth_mm", bytes: 2, signed: true, div: 1 }, { name: "temperature_C", bytes: 2, signed: true, div: 10 }, { name: "conductivity_uS_cm", bytes: 4, signed: false, div: 1 }] },
  2: { prefix: "TEROS12", fields: [{ name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 }, { name: "temperature_C", bytes: 2, signed: true, div: 10 }, { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 }] },
  3: { prefix: "TEROS21", fields: [{ name: "matric_potential_kPa", bytes: 4, signed: true, div: 10 }, { name: "temperature_C", bytes: 2, signed: true, div: 10 }] },
  4: { prefix: "SOLYX14", fields: [{ name: "dielectric_permittivity", bytes: 2, signed: false, div: 100 }, { name: "temperature_C", bytes: 2, signed: true, div: 10 }, { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 }, { name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 }] },
  5: { prefix: "SOLYX14", fields: [{ name: "VWC_m3_m3", bytes: 2, signed: false, div: 1000 }, { name: "temperature_C", bytes: 2, signed: true, div: 10 }, { name: "bulk_EC_uS_cm", bytes: 2, signed: false, div: 1 }] }
};

function sameLayout(m, t) {
  if (m.prefix !== t.prefix || m.fields.length !== t.fields.length) { return false; }
  return m.fields.every(function (f, i) {
    var g = t.fields[i];
    if (f.pad || g.pad) { return !!f.pad === !!g.pad && f.bytes === g.bytes; }
    return f.name === g.name && f.bytes === g.bytes && !!f.signed === !!g.signed && (f.div || 1) === (g.div || 1);
  });
}

function masterTypeFor(m) {
  var keys = Object.keys(MASTER_TYPES);
  for (var i = 0; i < keys.length; i++) { if (sameLayout(m, MASTER_TYPES[keys[i]])) { return parseInt(keys[i], 10); } }
  return null;
}

// Labels and names go into comments of the decoder: keep them on one line and never end the comment.
function commentText(t) { return String(t === undefined || t === null ? "" : t).replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\*\//g, "* /"); }

function fieldDescription(f) {
  if (f.pad) { return "padding (" + f.bytes + " bytes)"; }
  return commentText(f.name) + " (" + (f.signed ? "int" : "uint") + 8 * f.bytes + (f.div > 1 ? "/" + f.div : "") + ")";
}

// One parseSpecificSensor branch written like the master's own.
function typeBlock(n, m, needsReadField) {
  var len = m.fields.reduce(function (s, f) { return s + f.bytes; }, 0);
  var v = "t" + n + "_";
  var out = ["    else if (sensorType === " + n + " && ptr + " + len + " <= dataBytes.length) {",
             "        // " + commentText(m.label + (m.learnedFrom ? " (learned from " + m.learnedFrom.serial + ", " + m.learnedFrom.date + ")" : "")) + ", added by the SDI-12 setup tool"];
  var assigns = [];
  m.fields.forEach(function (f, i) {
    if (f.pad) { out.push("        ptr += " + f.bytes + "; // padding"); return; }
    var reader;
    if (f.bytes === 2) { reader = (f.signed ? "readInt16" : "readUint16") + "(dataBytes, ptr)"; }
    else if (f.bytes === 4) { reader = (f.signed ? "readInt32" : "readUint32") + "(dataBytes, ptr)"; }
    else { reader = "readField(dataBytes, ptr, " + f.bytes + ", " + !!f.signed + ")"; needsReadField.v = true; }
    out.push("        var " + v + i + " = " + reader + "; ptr += " + f.bytes + ";");
    assigns.push("        result[" + v + "pfx + " + JSON.stringify(f.name) + "] = " + v + i + (f.div > 1 ? " / " + f.div : "") + ";");
  });
  out.push("        var " + v + "pfx = multiSensor ? " + JSON.stringify(m.prefix + "_") + " + sdiAddress + \"_\" : \"\";");
  return out.concat(assigns).concat(["    }"]).join("\n") + "\n";
}

// Returns { text, config, types: {modelKey: number}, changes: [text], added: [{number, label, fields}] }.
function buildFormatter(sensors) {
  var cfg = [], types = {}, added = [], next = 6;
  for (var c0 = 0; c0 < maxAddress(); c0++) { cfg.push(0); }
  var sorted = sensors.slice().sort(function (a, b) { return a.address - b.address; });
  sorted.forEach(function (s) {
    var m = CATALOG[s.model];
    if (types[s.model] === undefined) {
      var t = masterTypeFor(m);
      if (t === null) { t = next++; added.push({ number: t, model: s.model, m: m }); }
      types[s.model] = t;
    }
    cfg[s.address - 1] = types[s.model];
  });
  var text = FORMATTER_TEMPLATE, changes = [];
  var cfgLine = "var SENSOR_CONFIG = [" + cfg.join(", ") + "];";
  var before = (/var SENSOR_CONFIG = \[[^\]]*\];/.exec(text) || [""])[0];
  text = text.replace(/var SENSOR_CONFIG = \[[^\]]*\];/, function () { return cfgLine; });
  if (before !== cfgLine) { changes.push("SENSOR_CONFIG: " + before.replace("var SENSOR_CONFIG = ", "").replace(";", "") + " -> " + cfgLine.replace("var SENSOR_CONFIG = ", "").replace(";", "")); }
  // Fix: the top bit of the battery bytes is the node's interrupt flag, not part of the voltage.
  var batOld = "    sensorData.BatV = readUint16(dataBytes, 0) / 1000;";
  if (text.indexOf(batOld) >= 0) {
    text = text.replace(batOld, function () { return "    sensorData.BatV = (readUint16(dataBytes, 0) & 0x7FFF) / 1000;  // top bit = interrupt flag (setup tool fix)"; });
    changes.push("BatV: mask the interrupt flag (top bit) out of the battery reading");
  }
  var needsReadField = { v: false };
  if (added.length) {
    var blocks = added.map(function (a) { return typeBlock(a.number, a.m, needsReadField); }).join("");
    text = text.replace(/(\n    return ptr;\n\}\n)/, function (all) { return "\n" + blocks.replace(/\n$/, "") + all; });
    var lens = added.map(function (a) { return "    if (sensorType === " + a.number + ") return " + a.m.bytes + ";  // " + commentText(a.m.label) + " (setup tool)"; }).join("\n");
    text = text.replace(/(\n    return 0;\n\}\n\nfunction parseSpecificSensor)/, function (all) { return "\n" + lens + all; });
    var docs = added.map(function (a) {
      return " * " + a.number + " = " + commentText(a.m.label) + " → " + a.m.fields.map(fieldDescription).join(", ") + " [" + a.m.bytes + " bytes, added by the setup tool]";
    }).join("\n");
    text = text.replace(/(\n \*\n \* OUTPUT FIELD NAMING:)/, function (all) { return "\n" + docs + all; });
    added.forEach(function (a) { changes.push("Added sensor type " + a.number + ": " + commentText(a.m.label) + " -> " + a.m.fields.map(fieldDescription).join(", ") + " (" + a.m.bytes + " bytes)"); });
    if (needsReadField.v) {
      text = text.replace(/(\nfunction decodeUplinkV3)/, function (all) {
        return "\nfunction readField(bytes, offset, n, signed) { var v = 0; for (var i = 0; i < n; i++) v = v * 256 + bytes[offset + i]; if (signed && v >= Math.pow(2, 8 * n - 1)) v -= Math.pow(2, 8 * n); return v; }  // setup tool" + all;
      });
      changes.push("Added helper readField() for 1- or 3-byte values");
    }
  }
  var names = sorted.map(function (s) { return "address " + s.address + " " + commentText(CATALOG[s.model].label) + " (type " + types[s.model] + ")"; });
  text = "// Node copy generated by the SDI-12 setup tool from the lab master formatter: " + names.join("; ") + "\n" +
    (changes.length ? "// Changes from the master: " + changes.join(" | ") + "\n" : "// No changes from the master.\n") + text;
  return { text: text, config: cfg, types: types, changes: changes, added: added.map(function (a) { return { number: a.number, model: a.model, label: a.m.label }; }) };
}

function generateFormatter(sensors) { return buildFormatter(sensors).text; }

// ---- Export: deployment record ---------------------------------------------------------

// Byte position of every payload field (FPort 2, DATAUP=0): 3 header bytes, then sensors in address order.
function payloadLayout(sensors) {
  var rows = [{ address: "", model: "", field: "battery (mV, top bit = interrupt)", offset: 0, bytes: 2, signed: false, div: 1000, key: "BatV" },
              { address: "", model: "", field: "payload_version", offset: 2, bytes: 1, signed: false, div: 1, key: "status" }];
  var off = HEADER_BYTES;
  sensors.slice().sort(function (a, b) { return a.address - b.address; }).forEach(function (s) {
    var m = CATALOG[s.model];
    m.fields.forEach(function (f) {
      rows.push({ address: s.address, model: s.model, field: f.pad ? "(padding)" : f.name, offset: off, bytes: f.bytes, signed: !!f.signed, div: f.div || 1, pad: !!f.pad,
        key: f.pad ? "" : (sensors.length > 1 ? m.prefix + "_" + s.address + "_" : "") + f.name });
      off += f.bytes;
    });
  });
  return rows;
}

// Decode a stored record, which may hold only the first bytes of a long payload (AT+PLDTA keeps 55): only values that
// are completely in it are returned. Returns { data, zero: [addresses that sent all zeros], partial, error }.
function decodeRecord(profile, gen, bytes) {
  var want = gen.budget.bytes, partial = bytes.length < want, full = bytes.slice(0, want), out;
  while (full.length < want) { full.push(0); }
  try { out = new Function(gen.formatter + "\nreturn decodeUplink;")()({ bytes: full, fPort: 2 }); }
  catch (e) { return { data: {}, zero: [], partial: partial, error: e.message }; }
  var rows = payloadLayout(profile.sensors), data = {}, ends = {}, zero = {};
  rows.forEach(function (r) {
    var end = r.offset + r.bytes;
    if (r.key && end <= bytes.length && out.data && out.data[r.key] !== undefined) { data[r.key] = out.data[r.key]; }
    if (r.address === "") { return; }
    ends[r.address] = end;
    if (zero[r.address] === undefined) { zero[r.address] = true; }
    if (full.slice(r.offset, end).some(function (b) { return b !== 0; })) { zero[r.address] = false; }
  });
  return { data: data, partial: partial, error: null,
           zero: Object.keys(zero).filter(function (a) { return zero[a] && ends[a] <= bytes.length; }).map(Number) };
}

// Short id of a configuration (same commands = same id), so a sheet can be matched to what was pushed.
function configId(commands) {
  var h = 0x811c9dc5, s = commands.join("\n");
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ("0000000" + h.toString(16)).slice(-8);
}

function csvCell(v) { v = v === undefined || v === null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

// One row per sensor, node details repeated on each row (easy to paste into a shared sheet).
function deploymentCsv(profile, gen, node) {
  var head = ["node_name", "dev_eui", "site", "firmware", "date", "config_id", "interval_min", "warmup_ms", "payload_bytes",
              "address", "model", "model_label", "serial", "read", "ttt_s", "values", "dataconv", "payload_offset", "payload_bytes_sensor", "fields",
              "formatter_type", "formatter_type_added", "formatter_sensor_config"];
  var lines = [head.join(",")];
  var off = HEADER_BYTES;
  var fi = gen.formatterInfo;
  profile.sensors.slice().sort(function (a, b) { return a.address - b.address; }).forEach(function (s) {
    var m = CATALOG[s.model];
    var fields = m.fields.filter(function (f) { return !f.pad; }).map(function (f) { return f.name + "(" + (f.signed ? "i" : "u") + 8 * f.bytes + (f.div > 1 ? "/" + f.div : "") + ")"; }).join(" ");
    lines.push([node.name, node.id, node.site, node.firmware, node.date, gen.configId, profile.tdcMinutes, profile.warmupMs, gen.budget.bytes,
      s.address, s.model, m.label, s.serial || "", s.mode === "concurrent" ? "C!" : "M!", sensorTtt(s), s.values !== undefined ? s.values : m.returns.length,
      m.dataconv, off, m.bytes, fields, fi.types[s.model], fi.added.some(function (a) { return a.model === s.model; }) ? "yes" : "no",
      "[" + fi.config.join(", ") + "]"].map(csvCell).join(","));
    off += m.bytes;
  });
  return lines.join("\r\n") + "\r\n";
}

function esc(s) { return String(s === undefined || s === null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

function formatterSection(fi) {
  var blocks = fi.added.map(function (a) {
    var m = (/(    else if \(sensorType === N &&[\s\S]*?\n    \}\n)/.exec(fi.text.replace(new RegExp("sensorType === " + a.number + " &&"), "sensorType === N &&")) || [""])[0]
      .replace("sensorType === N &&", "sensorType === " + a.number + " &&");
    return "<h3>Type " + a.number + ": " + esc(a.label) + "</h3><p>In <code>parseSpecificSensor</code>, before <code>return ptr;</code>:</p><pre>" + esc(m) +
      "</pre><p>In <code>getSensorPayloadLength</code>, before <code>return 0;</code>:</p><pre>" + esc((new RegExp("    if \\(sensorType === " + a.number + "\\) return [^\\n]*").exec(fi.text) || [""])[0]) + "</pre>";
  }).join("");
  return "<h2>Things Stack formatter for this node</h2><p>Start from the lab master formatter and make these changes (or paste the node's exported .js file into the device's own Uplink formatter):</p>" +
    "<ul>" + (fi.changes.length ? fi.changes.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") : "<li>No changes: the master works as is.</li>") + "</ul>" +
    "<pre>var SENSOR_CONFIG = [" + fi.config.join(", ") + "];</pre>" + blocks;
}

// Self-contained printable page (open, then Print / Save as PDF).
function deploymentSheet(profile, gen, node) {
  var sens = profile.sensors.slice().sort(function (a, b) { return a.address - b.address; });
  var sRows = sens.map(function (s) {
    var m = CATALOG[s.model];
    return "<tr><td>" + s.address + "</td><td>" + esc(m.label) + (m.learned ? " <i>(learned)</i>" : "") + "</td><td class=m>" + esc(s.serial || "-") + "</td><td>" + (s.mode === "concurrent" ? "C!" : "M!") +
      "</td><td>" + esc(sensorTtt(s)) + "</td><td>" + esc(s.values !== undefined ? s.values : m.returns.length) + "</td><td class=m>" + esc(m.dataconv) + "</td><td class=chk></td></tr>";
  }).join("");
  var lRows = payloadLayout(profile.sensors).map(function (r) {
    return "<tr" + (r.pad ? " class=pad" : "") + "><td>" + r.offset + (r.bytes > 1 ? "-" + (r.offset + r.bytes - 1) : "") + "</td><td>" + esc(r.address) + "</td><td class=m>" + esc(r.field) +
      "</td><td>" + (r.signed ? "int" : "uint") + 8 * r.bytes + "</td><td>" + (r.div > 1 ? "/" + r.div : "") + "</td><td class=m>" + esc(r.key || "") + "</td></tr>";
  }).join("");
  var title = node.name || node.id || "SDI-12-LB node";
  var info = [["Node name", node.name], ["DevEUI", node.id], ["Site", node.site], ["Firmware", node.firmware], ["Date", node.date], ["Config ID", gen.configId],
              ["Interval", profile.tdcMinutes + " min"], ["12 V warm-up", profile.warmupMs + " ms"], ["Payload", gen.budget.bytes + " bytes, FPort 2, DR3"], ["Slots", gen.budget.slotsUsed + " of " + gen.budget.slotLimit]];
  return "<!DOCTYPE html><html><head><meta charset=utf-8><title>" + esc(title) + " deployment record</title><style>" +
    "body{font:12px/1.4 system-ui,sans-serif;margin:16mm;color:#000}h1{font-size:18px;margin:0 0 6px}h3{font-size:12px;margin:8px 0 2px}p{margin:4px 0}code{font:11px ui-monospace,Menlo,Consolas,monospace}h2{font-size:13px;margin:14px 0 4px}" +
    "table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 5px;text-align:left;vertical-align:top}th{background:#eee}" +
    ".m,pre{font:11px ui-monospace,Menlo,Consolas,monospace}.chk{width:40px}.pad{color:#888}.info td:first-child{width:110px;font-weight:600}" +
    "pre{border:1px solid #999;padding:6px;white-space:pre-wrap;margin:0}pre.code{font-size:9px;line-height:1.3;word-break:break-word}.appendix{margin-top:16px}@media print{body{margin:10mm}button{display:none}.appendix{break-before:page}pre{break-inside:auto}}</style></head><body>" +
    "<button onclick='print()' style='float:right'>Print / Save as PDF</button><h1>" + esc(title) + "</h1><div style='margin:-4px 0 8px;color:#444'>SDI-12-LB deployment record</div>" +
    "<table class=info>" + info.map(function (r) { return "<tr><td>" + esc(r[0]) + "</td><td class=m>" + esc(r[1] || "") + "</td></tr>"; }).join("") + "</table>" +
    "<h2>Sensors</h2><table><tr><th>Addr</th><th>Model</th><th>Serial</th><th>Read</th><th>ttt s</th><th>Values</th><th>DATACONV</th><th>Installed</th></tr>" + sRows + "</table>" +
    "<h2>Payload layout (byte offsets, big-endian)</h2><table><tr><th>Bytes</th><th>Addr</th><th>Field</th><th>Type</th><th>Scale</th><th>Formatter key</th></tr>" + lRows + "</table>" +
    "<h2>AT commands</h2><pre>" + esc(gen.commands.join("\n")) + "</pre>" + formatterSection(gen.formatterInfo) +
    "<h2>Notes</h2><div style='border:1px solid #999;height:60px'></div>" +
    "<div class=appendix><button id=copyF style='float:right' onclick=\"var t=document.getElementById('fmt').textContent,b=this,ok=function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy decoder'},1500)};" +
    "if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(ok,function(){fb(t);ok()})}else{fb(t);ok()}\">Copy decoder</button>" +
    "<script>function fb(t){var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(a)}<\/script>" +
    "<h2>Appendix: Things Stack formatter for " + esc(title) + "</h2>" +
    "<p>Complete node copy (config " + esc(gen.configId) + "). Paste into the device's Payload formatters, Uplink, Custom JavaScript formatter.</p>" +
    "<pre class=code id=fmt>" + esc(gen.formatter) + "</pre></div></body></html>";
}

// ---- Transport + AT client -----------------------------------------------------

// A transport has: connect(), write(text), disconnect(), and sets .onLine = function(line).

// Status lines the node prints on its own around every uplink (bench, v1.3.2). They can arrive in the middle
// of any reply, so they are shown in the console but never treated as part of a reply.
var RADIO_NOISE = [
  /^\*+\s.*\s\*+$/,                       // ***** UpLinkCounter= 12 *****
  /^(TX|RX) on freq\b/i,                    // TX on freq 904.700 MHz at DR 3
  /^(tx|rx)(Done|Timeout|Error)\b/i         // txDone, rxTimeout, ...
];
function isRadioNoise(line) {
  for (var i = 0; i < RADIO_NOISE.length; i++) { if (RADIO_NOISE[i].test(line)) { return true; } }
  return false;
}

// A reply can come ~10 s late (bench 2026-12-01), after its command timed out. Replies to settings don't say which
// command they answer, so the next command waits for the late one, up to this long after the timeout.
var LATE_REPLY_MS = 10000;
// Commands start with AT; a bare word of letters and digits typed as a command is a PIN.
function looksLikePin(cmd) { return !/^AT(Z$|\+|$)/i.test(cmd) && /^[A-Za-z0-9]{4,16}$/.test(cmd); }

function AtClient(transport, opts) {
  this.t = transport;
  this.opts = opts || {};
  this.eol = this.opts.eol !== undefined ? this.opts.eol : "\r\n";
  this.timeoutMs = this.opts.timeoutMs || 3000;
  this.pin = this.opts.pin || "";
  this.pinFormat = this.opts.pinFormat || "{pin}";
  this.log = this.opts.log || function () {};
  this.collector = null;
  this.chain = Promise.resolve();
  this.closed = false;
  this.cancel = null;
  this.late = null;      // a command that timed out and may still be answered: { cmd, until, done }
  this.lateMs = this.opts.lateMs !== undefined ? this.opts.lateMs : LATE_REPLY_MS;
  this.secret = "";      // a PIN typed as a command, masked like the one in the PIN box
  var self = this;
  transport.onLine = function (raw) {
    // The console shows every line exactly as received (untrimmed, blank lines too), except a PIN the node echoes.
    // Parsing uses the trimmed text.
    var line = raw.trim();
    self.log("<", raw.length === 0 ? "(blank line)" : self.mask(line) !== line ? self.mask(line) : raw);
    if (line.length > 0 && self.collector) { self.collector(line); }
  };
}

AtClient.prototype.setOptions = function (o) {
  if (o.timeoutMs) { this.timeoutMs = o.timeoutMs; }
  if (o.pin !== undefined) { this.pin = o.pin; }
  if (o.pinFormat) { this.pinFormat = o.pinFormat; }
  if (o.eol !== undefined) { this.eol = o.eol; }
};

AtClient.prototype.mask = function (text) {
  return text && (text === this.pin || text === this.secret) ? "(PIN)" : text;
};

// After a timeout: listen for the late reply, and make the next command wait for it (see LATE_REPLY_MS).
AtClient.prototype._expectLate = function (cmd) {
  var self = this;
  var late = self.late = { cmd: cmd, until: Date.now() + self.lateMs, done: null };
  self.collector = function (line) {
    if (isRadioNoise(line)) { late.until = Math.max(late.until, Date.now() + self.lateMs); return; }
    if (line === "OK" || /^(AT_[A-Z_]*)?ERROR/i.test(line) || /correct password/i.test(line)) {
      self.log("i", "That was the late answer to " + cmd + "; it is not used.");
      self.forgetLate();
    }
  };
};
// Nothing more is coming (the late reply arrived, the wait is over, or the node restarted).
AtClient.prototype.forgetLate = function () {
  var late = this.late;
  if (!late) { return; }
  this.late = null; this.collector = null;
  if (late.done) { late.done(); }
};
AtClient.prototype._settle = function () {
  var self = this, late = self.late;
  if (!late) { return Promise.resolve(); }
  if (Date.now() >= late.until) { self.forgetLate(); return Promise.resolve(); }
  self.log("i", "Waiting for the node's late answer to " + late.cmd + " first, so it isn't mistaken for the next one.");
  return new Promise(function (resolve, reject) {
    var timer;
    late.done = function () { clearTimeout(timer); resolve(); };
    self.cancel = function (err) { clearTimeout(timer); self.late = null; self.collector = null; reject(err); };
    (function wait() {
      if (Date.now() >= late.until) { self.forgetLate(); return; }
      timer = setTimeout(wait, late.until - Date.now());
    })();
  });
};

// Serialized: one command in flight at a time. Resolves {ok, reply, warnings, raw}.
// Called when the connection is lost: fails the command in flight and every later one at once,
// so a dropped Bluetooth link is reported instead of looking like "no reply".
AtClient.prototype.markClosed = function (why) {
  this.closed = true;
  if (this.cancel) { this.cancel(new Error(why || "Not connected: the connection was closed.")); }
};

AtClient.prototype.command = function (cmd, timeoutMs) {
  var self = this;
  if (self.closed) { return Promise.reject(new Error("Not connected: the connection was closed.")); }
  var run = function () {
    if (self.closed) { return Promise.reject(new Error("Not connected: the connection was closed.")); }
    return self._settle().then(function () { return self._run(cmd, timeoutMs || self.timeoutMs, false); });
  };
  var p = self.chain.then(run, run);
  self.chain = p.catch(function () {});
  return p;
};

// Bench 2026-12-02: while the node sends its own uplink (radio lines such as "TX on freq ...") a reply can be ~10 s
// late, so each radio line restarts the wait. AT_BUSY_ERROR (node busy sending) means the command was not run:
// wait 3 s and send it again, for up to ~30 s.
var BUSY_RETRY_MS = 3000, BUSY_RETRIES = 10;
AtClient.prototype._run = function (cmd, timeoutMs, isRetry, busyTry) {
  var self = this;
  busyTry = busyTry || 0;
  var secret = looksLikePin(cmd) || (!!self.pin && cmd === self.pin);
  if (secret) { self.secret = cmd; }
  return new Promise(function (resolve, reject) {
    var raw = [];
    var onTimeout = function () {
      self._expectLate(self.mask(cmd));
      reject(new Error("Timed out waiting for reply to " + self.mask(cmd)));
    };
    var timer = setTimeout(onTimeout, timeoutMs);
    self.cancel = function (err) { clearTimeout(timer); self.collector = null; reject(err); };

    self.collector = function (line) {
      raw.push(line);
      if (isRadioNoise(line)) { clearTimeout(timer); timer = setTimeout(onTimeout, timeoutMs); return; }
      if (/^AT_BUSY_ERROR/i.test(line) && busyTry < BUSY_RETRIES) {
        clearTimeout(timer);
        self.collector = null;
        self.log("i", "The node is busy (sending a reading). Trying " + self.mask(cmd) + " again in " + BUSY_RETRY_MS / 1000 + " s.");
        setTimeout(function () {
          if (self.closed) { reject(new Error("Not connected: the connection was closed.")); return; }
          self._run(cmd, timeoutMs, isRetry, busyTry + 1).then(resolve, reject);
        }, BUSY_RETRY_MS);
        return;
      }
      if (secret && /correct password/i.test(line)) {   // a PIN typed as a command is answered without an OK
        clearTimeout(timer);
        self.collector = null;
        resolve({ ok: !/incorrect/i.test(line), reply: line, warnings: [], raw: raw });
        return;
      }
      if (/incorrect password/i.test(line)) {
        clearTimeout(timer);
        self.collector = null;
        if (isRetry) { reject(new Error("Node still reports an incorrect password after sending the PIN")); return; }
        if (!self.pin) { reject(new Error("Node asked for the PIN. Enter it and run again.")); return; }
        self.log("i", "Node asked for the PIN, sending it and retrying " + cmd);
        self._sendPin().then(function () { return self._run(cmd, timeoutMs, true); }).then(resolve, reject);
        return;
      }
      if (line === "OK" || /^AT_[A-Z_]*ERROR/i.test(line) || /^ERROR/i.test(line)) {   // AT_ERROR, AT_PARAM_ERROR, AT_BUSY_ERROR (bench)
        clearTimeout(timer);
        self.collector = null;
        var ok = (line === "OK");
        var warnings = [];
        var reply = [];
        raw.forEach(function (l) {
          if (l === "OK" || l === cmd) { return; }
          if (/^Attention:/i.test(l)) { warnings.push(l); return; }
          if (/^AT\+/.test(l)) { return; }               // echoed command
          if (/^RETURN DATA:/i.test(l)) { return; }
          if (/correct password/i.test(l)) { return; }
          if (isRadioNoise(l)) { return; }               // LoRa status lines the node prints on its own
          reply.push(l);
        });
        resolve({ ok: ok, reply: reply.join("\n").trim(), warnings: warnings, raw: raw });
      }
    };
    self.log(">", self.mask(cmd));
    self.t.write(cmd + self.eol).catch(function (e) { clearTimeout(timer); self.collector = null; reject(e); });
  });
};

// Send the PIN before anything else. Serialized with commands. Resolves {ok: true (accepted) | false (rejected) | null (no answer), note}.
// The PIN line gets "Correct Password" / "Incorrect Password" and no OK.
AtClient.prototype.unlock = function (timeoutMs) {
  var self = this;
  var run = function () {
    if (self.closed) { return Promise.reject(new Error("Not connected: the connection was closed.")); }
    if (!self.pin) { return Promise.resolve({ ok: null, note: "No PIN entered." }); }
    return self._settle().then(function () { return new Promise(function (resolve, reject) {
      var done = function (ok, note) { clearTimeout(timer); self.collector = null; resolve({ ok: ok, note: note }); };
      var timer = setTimeout(function () { done(null, "No answer to the PIN within " + Math.round((timeoutMs || 4000) / 1000) + " s."); }, timeoutMs || 4000);
      self.cancel = function (err) { clearTimeout(timer); self.collector = null; reject(err); };
      self.collector = function (line) {
        if (/incorrect password/i.test(line)) { done(false, "The node rejected the PIN."); }
        else if (/correct password/i.test(line)) { done(true, "PIN accepted."); }
        // Bench 2026-12-01: a node that is already unlocked answers the PIN line with AT_ERROR (it reads it as an
        // unknown command). Carry on at once; if a PIN is needed after all, the next command's
        // "Incorrect Password" resends it automatically.
        else if (/^AT_ERROR/i.test(line)) { done(true, "The node was already unlocked."); }
      };
      self.log(">", "(PIN)");
      self.t.write(self.pinFormat.replace("{pin}", self.pin) + self.eol).catch(function (e) { clearTimeout(timer); self.collector = null; reject(e); });
    }); });
  };
  var p = self.chain.then(run, run);
  self.chain = p.catch(function () {});
  return p;
};

AtClient.prototype._sendPin = function () {
  var self = this;
  var line = self.pinFormat.replace("{pin}", self.pin);
  self.log(">", "(PIN)");
  return self.t.write(line + self.eol).then(function () { return sleep(400); });
};

// ---- Fake node -------------------------------------------------------------------
// Mimics the replies we recorded from a real SDI-12-LB (v1.3.2). Starts in the stale
// "before cleanup" state we found on the bench, so the diff has something to show.
// opts.radioNoiseEvery = n: before every n-th reply, print the LoRa status lines the real node prints around an uplink.

function FakeNode(opts) {
  opts = opts || {};
  this.latency = opts.latency !== undefined ? opts.latency : 15;
  this.firmware = opts.firmware || "1.3.2";
  this.radioNoiseEvery = opts.radioNoiseEvery || 0;
  this.replies = 0;
  this.uplinks = 0;
  // Pretend sensors for the detection demo: 1 and 2 support concurrent mode, 3 does not,
  // 5 is a model that is not in the catalog. Replies for an absent address are a guess (nothing).
  this.sensors = opts.sensors || {
    1: { id: "114METER   SLYX14100SX14000000530", c: { ttt: 1, n: 4 }, m: { ttt: 1, n: 3 }, data: "+1.19+20.5+16" },
    2: { id: "214METER   SLYX14100SX14000000367", c: { ttt: 1, n: 4 }, m: { ttt: 1, n: 3 }, data: "+1.08+20.8+0" },
    3: { id: "314METER   SLYX14100SX14000000536", c: null, m: { ttt: 1, n: 3 }, data: "+1.12+20.5+0" },
    5: { id: "514METER   TER12 112T12-00024895", c: { ttt: 1, n: 3 }, m: { ttt: 1, n: 3 }, data: "+1812+21.3+2" }
  };
  if (opts.newSensorAt0) { this.sensors[0] = { id: "014METER   SLYX14100SX14000000999", c: { ttt: 1, n: 4 }, m: { ttt: 1, n: 3 }, data: "+1.31+19.4+3" }; }
  this.requirePin = !!opts.requirePin;
  this.busyAfterPress = opts.busyAfterPress || 0;
  this.fakePin = "123456";
  this.authed = !this.requirePin;
  this.onLine = null;
  this.buf = "";
  this.state = {
    ALLDATAMOD: "0", DATAUP: "0", "12VT": "5000", TDC: "1200000", ADR: "1", DR: "0", CHE: opts.che || "2",
    COMMAND: {}, DATACONV: {}, DATACUT: {}
  };
  // LoRaWAN join (bench 2026-12-08): the node joins our network only on sub-band 2 (AT+CHE=2, applied at a restart).
  // While it isn't joined, AT+DR=3 answers OK but AT+DR=? reads 0. opts.joined: false starts it unjoined.
  this.activeChe = this.state.CHE;
  this.joined = opts.joined !== false && this.activeChe === "2";
  this.joinMs = opts.joinMs !== undefined ? opts.joinMs : 1500;
  this.onRestart = null;   // the pretend Bluetooth device drops its link here, like the real node
  var st = this.state;
  var oldCmds = ["1C!,0,2,0", "2C!,0,2,0", "3C!,2,2,0", "1D0!,0,0,0", "2D0!,0,0,0", "3D0!,0,0,0"];
  oldCmds.forEach(function (c, i) { st.COMMAND[slotName(i + 1)] = c; });
  for (var i = 1; i <= 6; i++) { st.DATACONV[slotName(i)] = "1,2+2,2+3,2+4,2"; }
  for (var j = 1; j <= 3; j++) { st.DATACUT[slotName(j)] = "32,2,1~32"; }
}

FakeNode.prototype.connect = function () { return Promise.resolve(); };
FakeNode.prototype.disconnect = function () { return Promise.resolve(); };

FakeNode.prototype.write = function (text) {
  var self = this;
  this.buf += text;
  var parts = this.buf.split(/\r\n|\r|\n/);
  this.buf = parts.pop();
  parts.forEach(function (line) {
    if (line.length === 0) { return; }
    setTimeout(function () { self._handle(line.trim()); }, self.latency);
  });
  return Promise.resolve();
};

FakeNode.prototype._emit = function (lines) {
  var self = this;
  // Real node: a blank line comes before the OK.
  var okAt = lines.lastIndexOf("OK");
  if (okAt >= 0) { lines = lines.slice(0, okAt).concat(["", "OK"], lines.slice(okAt + 1)); }
  this.replies++;
  if (this.radioNoiseEvery && this.replies % this.radioNoiseEvery === 0) {
    this.uplinks++;
    lines = ["***** UpLinkCounter= " + this.uplinks + " *****", "TX on freq 904.700 MHz at DR 3", "txDone",
      "RX on freq 923.300 MHz at DR 8", "rxTimeout"].concat(lines);
  }
  lines.forEach(function (l, i) {
    setTimeout(function () { if (self.onLine) { self.onLine(l); } }, i * 3);
  });
};

FakeNode.prototype._handle = function (line) {
  var st = this.state;
  if (this.busyUntil && Date.now() < this.busyUntil) { if (line !== this.fakePin) { this._emit(["", "", "AT_BUSY_ERROR"]); } return; }
  if (line === this.fakePin) {
    // Real node (bench 2026-12-01): "Correct Password" when it was locked, AT_ERROR when it was already unlocked.
    if (this.authed && this.requirePin && this.pinSeen) { this._emit(["", "AT_ERROR"]); return; }
    this.authed = true; this.pinSeen = true; this._emit(["", "Correct Password"]); return;
  }
  if (!this.authed) { this._emit(["Incorrect Password"]); return; }
  var cf = /^AT\+CFGDEV=([^,]+),(\d+)(?:,(\d+))?$/i.exec(line);
  if (cf) { this._cfgdev(line, cf[1], cf[3] === "1"); return; }
  if (/^AT\+VER=\?$/i.test(line)) { this._emit(["US915 v" + this.firmware, "OK"]); return; }
  if (/^ATZ$/i.test(line)) { this._restart(); return; }
  if (/^AT\+FDR$/i.test(line)) {
    // Bench 2026-12-08: factory values for the settings, sub-band 0; the command slots and DATACONVs are kept.
    Object.assign(st, { ALLDATAMOD: "0", "12VT": "1000", ADR: "1", DR: "0", TDC: "1200000", CHE: "0" });
    this._restart(); return;
  }
  if (/^AT\+NJS=\?$/i.test(line)) { this._emit([this.joined ? "1" : "0", "OK"]); return; }
  var m = /^AT\+([A-Z0-9]+)(?:=(.*))?$/i.exec(line);
  if (!m) { this._emit(["AT_ERROR"]); return; }
  var name = m[1].toUpperCase();
  var val = m[2];
  var query = (val === "?");

  var slot = /^(COMMAND|DATACONV|DATACUT)([1-9A-F])$/.exec(name);
  if (slot) {
    var kind = slot[1], sn = slot[2];
    if (query) {
      var v = st[kind][sn];
      if (v === undefined) { v = (kind === "COMMAND") ? "NULL,0,0,0" : (kind === "DATACUT" ? "0,0,0" : "0,0"); }   // real empty-slot replies
      this._emit([v + "     ", "OK"]);
    } else { st[kind][sn] = val; this._emit(["OK"]); }
    return;
  }
  if (name === "PLDTA") {
    var pm = /^(\d+),0$/.exec(val || "");
    if (!pm) { this._emit(["AT_PARAM_ERROR"]); return; }
    // Real node (bench 2026-12-01): record lines end with a space, and the output breaks every 256 characters
    // wherever that falls, even inside a hex byte.
    var dump = ["Stop Tx events when read sensor data"].concat(this._storedLines(parseInt(pm[1], 10)).map(function (l) { return l + " "; })).join("\n") + "\n";
    var cut = [];
    for (var at = 0; at < dump.length; at += 256) { cut.push(dump.slice(at, at + 256)); }
    var lines = cut.join("\n").split("\n");
    if (lines[lines.length - 1] === "") { lines.pop(); }
    this._emit(lines.concat(["Start Tx events", "OK"]));
    return;
  }
  if (name === "CMDEAR") {
    var r = /^(\d+),(\d+)$/.exec(val || "");
    if (!r) { this._emit(["AT_PARAM_ERROR"]); return; }
    for (var n = parseInt(r[1], 10); n <= parseInt(r[2], 10); n++) {
      delete st.COMMAND[slotName(n)]; delete st.DATACONV[slotName(n)]; delete st.DATACUT[slotName(n)];
    }
    this._emit(["OK"]);
    return;
  }
  if (name in st && typeof st[name] === "string") {
    if (query) { this._emit([name === "DR" && !this.joined ? "0" : st[name], "OK"]); return; }
    var out = [];
    if (name === "CHE") { out.push("Attention:Take effect after ATZ"); }
    if (name === "DR" && st.ADR !== "0") { out.push("Attention:Take effect after AT+ADR=0"); }
    st[name] = val;
    out.push("OK");
    this._emit(out);
    return;
  }
  this._emit(["AT_ERROR"]);
};

// ATZ / AT+FDR (bench 2026-12-08): the node restarts at once with no OK, printing its bootloader line; its Bluetooth
// link closes. It then needs the PIN again and joins the network (only on sub-band 2) after a while.
FakeNode.prototype._restart = function () {
  var self = this;
  this._emit(["", "Dragino OTA bootloader US915 v1.3"]);
  this.authed = !this.requirePin; this.pinSeen = false; this.joined = false;
  this.activeChe = this.state.CHE;
  clearTimeout(this.joinTimer);
  if (this.activeChe === "2") { this.joinTimer = setTimeout(function () { self.joined = true; }, this.joinMs); }
  setTimeout(function () { if (self.onRestart) { self.onRestart(); } }, 20);
};

// Single-command sensor access, like the real AT+CFGDEV: echo, "RETURN DATA:", the replies, OK.
FakeNode.prototype._cfgdev = function (echo, cmd, useD0) {
  var a = cmd.charAt(0);
  var s = this.sensors[a];
  var op = cmd.slice(1);
  var out = [echo, "RETURN DATA:"];
  var pad3 = function (n) { return ("000" + n).slice(-3); };
  if (s) {
    if (op === "I!") { out.push(s.id); }
    else if (op === "C!" && s.c) {
      out.push(a + pad3(s.c.ttt) + ("00" + s.c.n).slice(-2));
      if (useD0) { out.push(a + s.data); }
    } else if (op === "M!" && s.m) {
      out.push(a + pad3(s.m.ttt) + s.m.n);
      if (useD0) { out.push(a + s.data); }
    } else if (op === "D0!") { out.push(a); }
    else if (/^A\d!$/.test(op)) {
      var nb = op.charAt(1);
      if (!this.sensors[nb]) {
        delete this.sensors[a];
        s.id = nb + s.id.slice(1);
        this.sensors[nb] = s;
        out.push(nb);
      }
    }
  }
  out.push("OK");
  var self = this;
  setTimeout(function () { self._emit(out); }, 5);
};

// Practice "button press": the node samples its sensors with the configured slots and stores the record, like a
// real forced uplink. The payload is built from the node's own slots (not from the tool's config), so leftover
// slots or a wrong DATACONV show up in practice the same way they would on the bench.
FakeNode.prototype.uplinkPayload = function () {
  var st = this.state, out = [0x0E, 0x2E, 0x01];   // battery 3630 mV, payload version 1
  if (st.ALLDATAMOD !== "1") { return out; }       // DATACONV only captures with ALLDATAMOD=1 (bench finding)
  for (var n = 1; n <= SLOT_COUNT; n++) {
    var cmd = st.COMMAND[slotName(n)];
    if (!cmd) { continue; }
    var parts = cmd.split(","), sdi = parts[0], sendD0 = parts[2];
    var conv = st.DATACONV[slotName(n)];
    if (sendD0 === "2" || !conv) { continue; }      // C! starts are not captured; no DATACONV = nothing packed here
    var s = this.sensors[sdi.charAt(0)];
    var reads = /D0!$/.test(sdi) || (/M!$/.test(sdi) && sendD0 === "1");
    var nums = (s && reads ? (s.data.match(/[+-][0-9]*\.?[0-9]+/g) || []) : []).map(function (t) { return parseInt(t.replace(".", ""), 10); });
    conv.split("+").forEach(function (pair) {
      var pv = pair.split(","), idx = parseInt(pv[0], 10), w = parseInt(pv[1], 10);
      var v = nums[idx - 1] || 0;
      if (v < 0) { v += Math.pow(2, 8 * w); }
      for (var b = w - 1; b >= 0; b--) { out.push(Math.floor(v / Math.pow(2, 8 * b)) % 256); }
    });
  }
  return out;
};
// opts.busyAfterPress (ms): like the real node (bench 2026-12-01), it then reads its sensors and sends: the PIN gets
// no answer and commands get AT_BUSY_ERROR until it is done.
FakeNode.prototype.pressButton = function () {
  var self = this, bytes = this.uplinkPayload();
  this.records = this.records || [];
  this.records.push({ time: new Date(), bytes: bytes.slice(0, STORED_RECORD_MAX) });
  this.uplinks++;
  var radio = ["***** UpLinkCounter= " + this.uplinks + " *****", "TX on freq 904.700 MHz at DR 3", "txDone", "RX on freq 923.300 MHz at DR 8", "rxTimeout"];
  if (this.busyAfterPress) {
    this.busyUntil = Date.now() + this.busyAfterPress;
    setTimeout(function () { self._emit(radio); }, this.busyAfterPress);
  } else { this._emit(radio); }
  return bytes;
};
// Storage groups per record, as in the manual: up to 10 bytes 1, 25 bytes 2, 40 bytes 3, 55 bytes 4.
function storedGroups(len) { return len <= 10 ? 1 : len <= 25 ? 2 : len <= 40 ? 3 : 4; }
FakeNode.prototype._storedLines = function (n) {
  var lines = [], slot = 1, all = [];
  (this.records || []).forEach(function (r) { var g = storedGroups(r.bytes.length); all.push({ first: slot, last: slot + g - 1, r: r }); slot += g; });
  var from = Math.max(1, slot - n), pad4 = function (x) { return ("000" + x).slice(-4); }, p2 = function (x) { return ("0" + x).slice(-2); };
  all.forEach(function (e) {
    if (e.last < from) { return; }
    if (e.first < from) { for (var k = from; k <= e.last; k++) { lines.push(pad4(k)); } return; }   // window starts mid-record
    var d = e.r.time;
    // Real node (bench 2026-12-01): no leading zeros in the date ("2026/12/1 22:35:42").
    var ts = d.getUTCFullYear() + "/" + (d.getUTCMonth() + 1) + "/" + d.getUTCDate() + " " + p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()) + ":" + p2(d.getUTCSeconds());
    var hex = e.r.bytes.map(function (b) { return ("0" + b.toString(16)).slice(-2); });
    lines.push(pad4(e.first) + "-" + pad4(e.last) + " " + ts + " " + e.r.bytes.length + " " + hex.slice(0, 30).join(" "));
    if (hex.length > 30) { lines.push(hex.slice(30).join(" ")); }   // long records wrap onto a second line (bench)
  });
  return lines;
};

// Parse AT+PLDTA=n,0 output into records: [{ first, last, time: "YYYY/MM/DD hh:mm:ss" (UTC), len, bytes }].
// Handles a window that starts mid-record (bare slot numbers), wrapped hex lines, and other lines around them.
// Bench 2026-12-01: the real node prints dates without leading zeros ("2026/12/1 22:35:42") and breaks its output
// every 256 characters wherever that falls, even inside a hex byte ("... 19 0" / "e 22 01 ..."). So the output
// is read as a stream of tokens, and a token cut at a line end is joined with the start of the next line.
var STORED_TOKEN = { slot: /^\d{4}(-\d{4})?$/, date: /^\d{4}\/\d{1,2}\/\d{1,2}$/, time: /^\d{1,2}:\d{1,2}:\d{1,2}$/,
                     len: /^\d{1,3}$/, hex: /^[0-9a-fA-F]{2}$/ };
function parseStoredRecords(text) {
  var toks = [];
  String(text || "").split(/\r?\n/).forEach(function (raw) {
    if (isRadioNoise(raw.trim())) { return; }
    var parts = raw.trim().split(/\s+/).filter(Boolean);
    parts.forEach(function (p, k) { toks.push({ t: p, cut: k === parts.length - 1 }); });   // cut: last on its line
  });
  var i = 0;
  // Take the next token if it is a `kind`. A token at a line end is joined with the next one when the joined text is
  // a `kind` and either piece alone doesn't fit (the piece itself, or the next piece as a `next`).
  function take(kind, next) {
    if (i >= toks.length) { return null; }
    var a = toks[i], re = STORED_TOKEN[kind];
    if (a.cut && i + 1 < toks.length) {
      var b = toks[i + 1];
      if (re.test(a.t + b.t) && (!re.test(a.t) || (next && !STORED_TOKEN[next].test(b.t)))) { i += 2; return a.t + b.t; }
    }
    if (!re.test(a.t)) { return null; }
    i += 1;
    return a.t;
  }
  var recs = [], p2 = function (x) { return ("0" + x).slice(-2); };
  while (i < toks.length) {
    var at = i, slot = take("slot", "date");
    if (!slot) { i = at + 1; continue; }
    var date = take("date", "time"); if (!date) { continue; }   // a bare slot number: the window starts mid-record
    var time = take("time", "len"); if (!time) { continue; }
    var len = take("len", "hex"); if (!len) { continue; }
    var n = parseInt(len, 10), bytes = [], h;
    while (bytes.length < n && (h = take("hex", "hex"))) { bytes.push(parseInt(h, 16)); }
    var sl = slot.split("-"), d = date.split("/"), t = time.split(":");
    recs.push({ first: parseInt(sl[0], 10), last: parseInt(sl[1] || sl[0], 10),
                time: d[0] + "/" + p2(d[1]) + "/" + p2(d[2]) + " " + p2(t[0]) + ":" + p2(t[1]) + ":" + p2(t[2]), len: n, bytes: bytes });
  }
  return recs;
}

// ---- Firmware ---------------------------------------------------------------------------

var MIN_FIRMWARE = [1, 3, 0];   // AT+DATACONV and the AT+COMMANDx "send D0 = 2" option need v1.3.0

function parseVersion(text) {
  var m = /v?(\d+)\.(\d+)\.(\d+)/.exec(text || "");
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)] : null;
}
function versionAtLeast(v, min) {
  for (var i = 0; i < 3; i++) { if (v[i] !== min[i]) { return v[i] > min[i]; } }
  return true;
}
// Returns {version: "1.3.2"|null, ok: true|false|null, text}. Only reads; never throws for a missing reply.
// A PIN error is rethrown so the caller can say the PIN is needed.
async function readFirmware(client) {
  // The first command after the button press can wait several seconds: the node sends its own uplink first.
  var r;
  for (var attempt = 0; attempt < 2 && !r; attempt++) {
    try { r = await client.command("AT+VER=?", 10000); }
    catch (e) {
      if (/PIN|incorrect password|Not connected/i.test(e.message)) { throw e; }
      client.log("!", e.message + (attempt === 0 ? " (retrying once)" : ""));
      if (attempt === 1) { return { version: null, ok: null, text: e.message }; }
    }
  }
  var v = parseVersion(r.reply);
  if (!v) { return { version: null, ok: null, text: r.reply || r.raw.join(" | ") }; }
  return { version: v.join("."), ok: versionAtLeast(v, MIN_FIRMWARE), text: r.reply };
}

// ---- Sensor detection ---------------------------------------------------------------------

function parseId(reply, address) {
  var m = /^(.)(\d{2})(.{8})(.{6})(.{3})(.*)$/.exec((reply || "").replace(/^\s+/, "").split("\n")[0].replace(/\s+$/, ""));
  if (!m || m[1] !== String(address)) { return null; }
  return { address: address, sdi12Version: m[2], vendor: m[3].trim(), model: m[4].trim(), firmware: m[5], serial: m[6].trim(), raw: m[0] };
}

function findCatalogModel(idModel) {
  var keys = Object.keys(CATALOG);
  for (var i = 0; i < keys.length; i++) { if (CATALOG[keys[i]].idModel === idModel) { return keys[i]; } }
  return null;
}

function countNumbers(line) {
  var m = (line || "").match(/[+-][0-9]*\.?[0-9]+/g);
  return m ? m.length : 0;
}

// One AT+CFGDEV command. A timeout is NOT "nothing there": an empty address answers OK (after ~6 s) with no data, so
// silence means the node itself didn't answer (busy, hung or restarting; bench 2026-12-02). It comes back as a reply
// object with timedOut set (no reply text), so callers that only read .reply see nothing, and can tell the difference.
async function tryCfgdev(client, cmd, timeoutMs) {
  try { return await client.command(cmd, timeoutMs); }
  catch (e) {
    if (/^Timed out/.test(e.message)) { return { timedOut: true, ok: false, reply: "", raw: [], lines: [] }; }
    throw e;                                              // PIN problems, a closed connection, write errors: never hide these
  }
}

// Identify one address. Returns { id } for a sensor, {} for an empty address, { noAnswer: true } when the node didn't
// answer in time, or { garbled: text } when something answered but the reply can't be read (bench 2026-12-02:
// "24METER   SLYX14100SX..." with a character lost). Unclear answers are never guessed at and never mean "empty".
async function identifyAt(client, address, idTimeoutMs) {
  var r = await tryCfgdev(client, "AT+CFGDEV=" + address + "I!,0", idTimeoutMs);
  if (r.timedOut) { return { noAnswer: true }; }
  var id = parseId(r.reply, address);
  if (id) { return { id: id }; }
  var text = (r.reply || "").trim();
  return text ? { garbled: text } : {};
}

function parseStart(line, address, kind) {
  var re = kind === "C" ? /^(.)(\d{3})(\d{2})$/ : /^(.)(\d{3})(\d)$/;
  var m = re.exec((line || "").trim());
  if (!m || m[1] !== String(address)) { return null; }
  return { ttt: parseInt(m[2], 10), declared: parseInt(m[3], 10) };
}

// kind "C" or "M": start, wait, and read in one command (the node loses a pending result between commands).
async function testRead(client, address, kind, timeoutMs) {
  var r = await tryCfgdev(client, "AT+CFGDEV=" + address + kind + "!,3,1", timeoutMs);
  if (r.timedOut) { return { ok: false, timedOut: true, note: "the node didn't answer in time" }; }
  var lines = r.reply.split("\n").map(function (l) { return l.trim(); }).filter(function (l) { return l.length > 0; });
  var start = parseStart(lines[0], address, kind);
  var dataLine = null;
  lines.forEach(function (l) { if (l.charAt(0) === String(address) && /[+-][0-9]/.test(l)) { dataLine = l; } });
  if (!start) { return { ok: false, note: "start reply not understood: " + (lines[0] || "(empty)") }; }
  if (start.declared === 0) { return { ok: false, note: "sensor reported 0 values" }; }
  if (!dataLine) { return { ok: false, note: "no data after the start reply", ttt: start.ttt, declared: start.declared }; }
  return { ok: true, ttt: start.ttt, declared: start.declared, values: countNumbers(dataLine), data: dataLine };
}

async function probeAddress(client, address, timeoutMs, idTimeoutMs, knownId) {
  var res = { address: address, present: false };
  var id = knownId || null;
  if (!id) {
    var ida = await identifyAt(client, address, idTimeoutMs || timeoutMs);
    if (ida.noAnswer) { res.noAnswer = true; }
    if (ida.garbled) { res.garbled = ida.garbled; }
    id = ida.id || null;
  }
  if (!id) { return res; }
  res.present = true;
  res.id = id;
  res.catalogModel = findCatalogModel(id.model);

  var c = await testRead(client, address, "C", timeoutMs);
  res.concurrent = c;
  if (c.timedOut) { res.noAnswer = true; res.mode = null; return res; }   // don't conclude "M! only" from a node that went quiet
  if (c.ok) { res.mode = "concurrent"; res.ttt = c.ttt; res.values = c.values; res.declared = c.declared; res.data = c.data; return res; }
  var m = await testRead(client, address, "M", timeoutMs);
  res.sequential = m;
  if (m.timedOut) { res.noAnswer = true; }
  if (m.ok) { res.mode = "sequential"; res.ttt = m.ttt; res.values = m.values; res.declared = m.declared; res.data = m.data; return res; }
  res.mode = null;
  return res;
}

// Change a sensor's address (aAb!). Only the sensor answering at `from` is addressed, so the caller
// must make sure just one sensor is at that address (new sensors all ship at 0).
// Safety checks: the sensor must answer at `from`, `to` must be empty, and after the change the same
// serial must answer at `to`. If something still answers at `from`, a second sensor shares that address.
async function readdressSensor(client, from, to, idTimeoutMs, timeoutMs, o) {
  o = o || {};   // before: id already read at `from` (skips one identify); skipFreeCheck: `to` is known to be empty; checkOld: look for a second sensor at `from` (default true)
  if (!(to >= 0 && to <= 9) || to % 1 !== 0) { return { ok: false, note: "The new address must be 0-9 (0 = factory default; the config uses 1-" + maxAddress() + ")." }; }
  if (from === to) { return { ok: false, note: "The sensor is already at address " + to + "." }; }
  var before = o.before || null;
  if (!before) {
    var a0 = await identifyAt(client, from, idTimeoutMs);
    if (a0.noAnswer) { return { ok: false, noAnswer: true, note: "The node didn't answer in time when checking address " + from + ". It may be busy; try again." }; }
    if (a0.garbled) { return { ok: false, garbled: true, note: "The reply from address " + from + " was garbled (" + a0.garbled + "). Try again." }; }
    before = a0.id || null;
  }
  if (!before) { return { ok: false, note: "Nothing answered at address " + from + "." }; }
  if (!o.skipFreeCheck) {
    var at = await identifyAt(client, to, idTimeoutMs);
    if (at.id) { return { ok: false, note: "A sensor already answers at address " + to + ". Pick a free address." }; }
    if (at.noAnswer || at.garbled) { return { ok: false, noAnswer: !!at.noAnswer, garbled: !!at.garbled, note: "Couldn't confirm address " + to + " is free: " + (at.noAnswer ? "the node didn't answer in time" : "the reply was garbled (" + at.garbled + ")") + ". Try again." }; }
  }
  var rc = await tryCfgdev(client, "AT+CFGDEV=" + from + "A" + to + "!,0", timeoutMs || idTimeoutMs);
  if (!rc || !rc.ok) { return { ok: false, note: "The node did not confirm the address change (" + (!rc || rc.timedOut ? "no reply in time" : rc.raw.join(" | ")) + "). Check the sensor before continuing." }; }
  if (o.verify === false) {
    // Quick: trust the sensor's own reply (it answers with its new address) instead of identifying it again.
    if (rc.reply.trim().split("\n")[0].trim() !== String(to)) { return { ok: false, note: "The sensor replied '" + rc.reply.trim() + "' instead of its new address " + to + ". Check it with a scan." }; }
    var moved = {}; Object.keys(before).forEach(function (k) { moved[k] = before[k]; }); moved.address = to;
    return { ok: true, serial: before.serial, from: from, to: to, id: moved, stillAtOld: false, quick: true, note: "" };
  }
  var r1 = await tryCfgdev(client, "AT+CFGDEV=" + to + "I!,0", idTimeoutMs);
  var after = r1 ? parseId(r1.reply, to) : null;
  if (!after) { return { ok: false, note: "The sensor did not answer at the new address " + to + " (or several sensors answered at once). It may still be at " + from + ", or its change may not have been saved." }; }
  if (after.serial !== before.serial) { return { ok: false, note: "A different sensor (serial " + after.serial + ") answers at " + to + "; expected " + before.serial + "." }; }
  var stillThere = false;
  if (o.checkOld !== false) {
    var r2 = await tryCfgdev(client, "AT+CFGDEV=" + from + "I!,0", idTimeoutMs);
    stillThere = !!(r2 && parseId(r2.reply, from));
  }
  return { ok: true, serial: before.serial, from: from, to: to, id: after, stillAtOld: stillThere,
           note: stillThere ? "Another sensor still answers at address " + from + " (two sensors were sharing it). Address it next." : "" };
}

// Quick: identify only (no C!/M! test). Known models get their catalog defaults; unknown ones have no mode yet.
async function identifyAddress(client, address, idTimeoutMs) {
  var res = { address: address, present: false, quick: true };
  var ida = await identifyAt(client, address, idTimeoutMs);
  if (ida.noAnswer) { res.noAnswer = true; }
  if (ida.garbled) { res.garbled = ida.garbled; }
  var id = ida.id || null;
  if (!id) { return res; }
  res.present = true; res.id = id; res.catalogModel = findCatalogModel(id.model);
  if (res.catalogModel) { var m = CATALOG[res.catalogModel]; res.mode = "concurrent"; res.ttt = m.ttt; res.values = m.returns.length; }
  else { res.mode = null; }
  return res;
}

async function detectSensors(client, addresses, timeoutMs, progress, idTimeoutMs, quick) {
  var out = [];
  for (var i = 0; i < addresses.length; i++) {
    if (progress) { progress(i, addresses.length, addresses[i]); }
    out.push(quick ? await identifyAddress(client, addresses[i], idTimeoutMs) : await probeAddress(client, addresses[i], timeoutMs, idTimeoutMs));
  }
  if (progress) { progress(addresses.length, addresses.length, null); }
  return out;
}

// Parse "0-3,5" into [0,1,2,3,5] (single-digit SDI-12 addresses 0-9).
function parseAddressList(text) {
  var out = {};
  String(text).split(",").forEach(function (part) {
    var m = /^\s*(\d)\s*(?:-\s*(\d)\s*)?$/.exec(part);
    if (!m) { return; }
    var a = parseInt(m[1], 10), b = m[2] !== undefined ? parseInt(m[2], 10) : a;
    for (var n = Math.min(a, b); n <= Math.max(a, b); n++) { if (n >= 0 && n <= 9) { out[n] = true; } }
  });
  return Object.keys(out).map(Number).sort(function (x, y) { return x - y; });
}

// Detected, catalogued, working sensors -> profile sensor entries (with the facts we learned).
function sensorsFromDetection(results) {
  var sensors = [];
  results.forEach(function (r) {
    if (!r.present || !r.catalogModel || !r.mode) { return; }
    if (!(r.address >= 1 && r.address <= maxAddress())) { return; }   // outside the master formatter's addresses: needs re-addressing
    sensors.push({ address: r.address, model: r.catalogModel, mode: r.mode, serial: r.id.serial, ttt: r.ttt, values: r.values });
  });
  return sensors;
}

// ---- Read, diff, push, verify -------------------------------------------------------

var SETTING_KEYS = ["ALLDATAMOD", "DATAUP", "12VT", "TDC", "ADR", "DR"];

function isEmptyReply(s) {
  s = (s || "").trim();
  return s === "" || /^NULL\b/i.test(s) || /^[0,+\s]*$/.test(s);
}

async function queryValue(client, key) {
  var r = await client.command("AT+" + key + "=?");
  if (!r.ok) { throw new Error("AT+" + key + "=? failed: " + r.raw.join(" | ")); }
  return r.reply;
}

async function readNodeState(client, progress) {
  var state = { settings: {}, slots: [] };
  var total = SETTING_KEYS.length + SLOT_COUNT * 3;
  var done = 0;
  for (var i = 0; i < SETTING_KEYS.length; i++) {
    state.settings[SETTING_KEYS[i]] = await queryValue(client, SETTING_KEYS[i]);
    if (progress) { progress(++done, total); }
  }
  for (var n = 1; n <= SLOT_COUNT; n++) {
    var nm = slotName(n);
    var slot = { n: n };
    slot.command = await queryValue(client, "COMMAND" + nm);
    if (progress) { progress(++done, total); }
    slot.dataconv = await queryValue(client, "DATACONV" + nm);
    if (progress) { progress(++done, total); }
    slot.datacut = await queryValue(client, "DATACUT" + nm);
    if (progress) { progress(++done, total); }
    state.slots.push(slot);
  }
  return state;
}

function sameValue(current, desired) {
  var c = (current || "").trim();
  return c === desired || c.split(/\s+/)[0] === desired;
}

// Rows: {group, label, current, desired, status} where status is ok | change | new | stale
function diffState(state, expected) {
  var rows = [];
  SETTING_KEYS.forEach(function (k) {
    var cur = state.settings[k];
    rows.push({ group: "Settings", label: k, current: cur, desired: expected.settings[k], status: sameValue(cur, expected.settings[k]) ? "ok" : "change" });
  });
  expected.slots.forEach(function (ex) {
    var cur = state.slots[ex.n - 1];
    var nm = slotName(ex.n);
    pushSlotRow(rows, "COMMAND" + nm, cur.command, ex.command);
    pushSlotRow(rows, "DATACONV" + nm, cur.dataconv, ex.dataconv);
    // DATACUT is never part of our config: anything non-empty is leftover.
    pushSlotRow(rows, "DATACUT" + nm, cur.datacut, null);
  });
  return rows;
}

function pushSlotRow(rows, label, current, desired) {
  var curEmpty = isEmptyReply(current);
  var row = { group: "Slots", label: label, current: (current || "").trim(), desired: desired === null ? "(empty)" : desired, status: "ok" };
  if (desired === null) {
    if (!curEmpty) { row.status = "stale"; }
  } else if (curEmpty) {
    row.status = "new";
  } else if (!sameValue(current, desired)) {
    row.status = "change";
  }
  rows.push(row);
}

function summarize(rows) {
  var s = { ok: 0, change: 0, new: 0, stale: 0 };
  rows.forEach(function (r) { s[r.status]++; });
  return s;
}

// ATZ and AT+FDR restart the node (no OK; the Bluetooth link closes): the app expects that and reconnects.
function isRestartCommand(cmd) { return /^(ATZ|AT\+FDR)$/i.test(String(cmd || "").trim()); }
// Our network's US915 sub-band (bench 2026-12-08: after a factory reset the node had AT+CHE=0 and never joined).
var LAB_SUBBAND = "2";
// Is the node on the network, and on which sub-band? { joined: true|false|null, subband: "2"|...|null } (null = no answer).
async function readNetwork(client) {
  var out = { joined: null, subband: null };
  try { var j = await client.command("AT+NJS=?"); if (j.ok) { out.joined = /^1\b/.test(j.reply.trim()); } }
  catch (e) { if (/Not connected/i.test(e.message)) { throw e; } }
  try { var c = await client.command("AT+CHE=?"); if (c.ok) { out.subband = c.reply.trim().split(/\s+/)[0] || null; } }
  catch (e2) { if (/Not connected/i.test(e2.message)) { throw e2; } }
  return out;
}

async function pushCommands(client, commands, progress) {
  var warnings = [];
  for (var i = 0; i < commands.length; i++) {
    var r = await client.command(commands[i]);
    if (!r.ok) { throw new Error(commands[i] + " failed: " + r.raw.join(" | ")); }
    r.warnings.forEach(function (w) {
      // The node prints this after AT+DR even when AT+ADR=0 was just sent (bench 2026-12-02): say so plainly.
      if (/^AT\+DR=/.test(commands[i]) && /Take effect after AT\+ADR=0/i.test(w) && commands.slice(0, i).indexOf("AT+ADR=0") >= 0) {
        warnings.push("Data rate: the node reminds you that automatic data rate must be off (AT+ADR=0). The app already turned it off, so there is nothing to do.");
      } else { warnings.push(commands[i] + ": " + w); }
    });
    if (progress) { progress(i + 1, commands.length, commands[i]); }
  }
  return warnings;
}

if (typeof module !== "undefined") {
  module.exports = {
    CATALOG: CATALOG, EXAMPLE_MODELS: EXAMPLE_MODELS, useExampleModels: useExampleModels, legacyModels: legacyModels, fieldMaxText: fieldMaxText, generateConfig: generateConfig, buildSlots: buildSlots, validateProfile: validateProfile,
    AtClient: AtClient, FakeNode: FakeNode, readNodeState: readNodeState, diffState: diffState, summarize: summarize,
    pushCommands: pushCommands, isRestartCommand: isRestartCommand, readNetwork: readNetwork, LAB_SUBBAND: LAB_SUBBAND, isEmptyReply: isEmptyReply, slotName: slotName, sleep: sleep, setFormatterTemplate: function (t) { FORMATTER_TEMPLATE = t; },
    readFirmware: readFirmware, parseVersion: parseVersion, versionAtLeast: versionAtLeast,
    parseId: parseId, probeAddress: probeAddress, detectSensors: detectSensors, parseAddressList: parseAddressList,
    sensorsFromDetection: sensorsFromDetection, parseStoredRecords: parseStoredRecords, suggestModes: suggestModes, maxAddress: maxAddress, STORED_RECORD_MAX: STORED_RECORD_MAX, isRadioNoise: isRadioNoise, findCatalogModel: findCatalogModel, testRead: testRead, readdressSensor: readdressSensor, identifyAddress: identifyAddress, identifyAt: identifyAt, draftFromModel: draftFromModel, blankDraft: blankDraft,
    parseValues: parseValues, proposeModel: proposeModel, addReading: addReading, checkModel: checkModel, registerModel: registerModel,
    exportModels: exportModels, badModel: badModel, sameModel: sameModel, dropPracticeModels: dropPracticeModels, decodeRecord: decodeRecord, looksLikePin: looksLikePin, payloadLayout: payloadLayout, deploymentCsv: deploymentCsv, deploymentSheet: deploymentSheet, configId: configId, importModels: importModels, encodeValues: encodeValues, generateFormatter: generateFormatter, buildFormatter: buildFormatter
  };
}
// ==== CORE END ====
