(function () {
  "use strict";
  useExampleModels();   // older reference page: keeps the Solyx 14 example as a built-in type
  var $ = function (id) { return document.getElementById(id); };
  FORMATTER_TEMPLATE = $("formatterTpl").textContent;

/*BLE*/

  var profile = { tdcMinutes: 20, warmupMs: 5000, sensors: [] };
  var gen = null, client = null, transport = null, busy = false, fwText = "", scanRes = [], busKnown = {};

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) { Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); }
    if (text !== undefined) { e.textContent = text; }
    return e;
  }
  function copyText(text, btn) {
    var done = function () { if (btn) { var o = btn.textContent; btn.textContent = "Copied"; setTimeout(function () { btn.textContent = o; }, 1200); } };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); }); }
    else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = el("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }
  function download(name, text, type) {
    var a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain" })); a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }

  // ---- Console: everything goes here ----
  function logLine(dir, text) {
    var t = new Date().toTimeString().slice(0, 8);
    var log = $("log");
    log.textContent += t + " " + dir + " " + text + "\n";
    log.scrollTop = log.scrollHeight;
  }
  function msg(boxId, kind, text) {
    if (text) { logLine("i", text); }
    var b = $(boxId); b.textContent = "";
    if (text) { b.appendChild(el("div", { "class": "msg " + kind }, text)); }
  }
  function setStatus(t) { $("status").textContent = t; }

  // ---- Options ----
  function opts() {
    return {
      timeoutMs: parseInt($("timeoutMs").value, 10) || 3000,
      sensorTimeoutMs: parseInt($("sensorTimeoutMs").value, 10) || 20000,
      idTimeoutMs: parseInt($("idTimeoutMs").value, 10) || 10000,
      namePrefix: $("namePrefix").value,
      eol: $("eol").value, pin: $("pin").value, pinFormat: $("pinFormat").value || "{pin}",
      chunk: parseInt($("chunk").value, 10) || 20, chunkDelay: parseInt($("chunkDelay").value, 10) || 0
    };
  }
  function applyOpts() { if (client) { client.setOptions(opts()); } }
  ["timeoutMs", "eol", "pin", "pinFormat"].forEach(function (id) { $(id).addEventListener("input", applyOpts); $(id).addEventListener("change", applyOpts); });
  try { var sp = localStorage.getItem("sdi12.namePrefix"); if (sp !== null) { $("namePrefix").value = sp; } } catch (e) { /* ignore */ }
  $("namePrefix").addEventListener("input", function () { try { localStorage.setItem("sdi12.namePrefix", $("namePrefix").value); } catch (e) { /* ignore */ } });

  // ---- Buttons / state ----
  function updateButtons() {
    var c = !!client, ok = gen && gen.errors.length === 0;
    $("connect").disabled = c || busy;
    $("disconnect").disabled = !c || busy;
    $("unlock").disabled = !c || busy;
    $("learnAgain").disabled = !c || busy;
    $("btnScan").disabled = !c || busy;
    $("btnRead").disabled = !c || busy || !ok;
    $("btnPush").disabled = !c || busy || !ok;
    $("btnVerify").disabled = !c || busy || !ok;
    $("consoleInput").disabled = !c || busy;
    $("consoleSend").disabled = !c || busy;
    $("useScan").disabled = busy || sensorsFromDetection(scanRes).length === 0;
    $("btnNext").disabled = !c || busy || freeAddresses().length === 0;
    document.querySelectorAll("#sensorRows .rowAct button, #sensorRows .rowAct select").forEach(function (e) { e.disabled = !c || busy; });
    $("scanWhy").textContent = !c ? "Not connected (node drops BLE after 60 s idle; press its button 1-3 s)." : (busy ? "Busy." : "");
  }
  function syncConn() {
    var ble = $("connBle").checked;
    $("bleOpts").hidden = !ble; $("fakeOpts").hidden = ble;
  }
  $("connBle").addEventListener("change", syncConn); $("connFake").addEventListener("change", syncConn);
  if (!navigator.bluetooth) { $("connBle").disabled = true; $("connBle").parentNode.title = "Web Bluetooth needs Chrome or Edge"; }
  else { $("connBle").checked = true; $("connFake").checked = false; }
  syncConn();

  // ---- Learned models: kept in this browser and inside saved profiles ----
  var LIB_KEY = "sdi12.models";
  function libRead() { try { return JSON.parse(localStorage.getItem(LIB_KEY) || "{}"); } catch (e) { return {}; } }
  function libWrite(obj) { try { localStorage.setItem(LIB_KEY, JSON.stringify(obj)); } catch (e) { logLine("!", "Could not store learned models in this browser: " + e.message); } }
  function libSave(keys) { var lib = libRead(), add = exportModels(keys); Object.keys(add).forEach(function (k) { lib[k] = add[k]; }); libWrite(lib); }
  importModels(libRead());

  function renderModels() {
    var tb = $("modelRows"); tb.textContent = "";
    var keys = Object.keys(CATALOG);
    $("modelCount").textContent = String(keys.length);
    keys.forEach(function (k) {
      var m = CATALOG[k], tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, k));
      tr.appendChild(el("td", null, m.label + (m.learned ? " (learned" + (m.learnedFrom ? " " + m.learnedFrom.date : "") + ")" : " (built-in)")));
      tr.appendChild(el("td", { "class": "mono" }, m.dataconv));
      tr.appendChild(el("td", { "class": "mono" }, m.fields.map(function (f) { return f.pad ? "pad" + f.bytes : f.name + ":" + (f.signed ? "i" : "u") + (8 * f.bytes) + (f.div > 1 ? "/" + f.div : ""); }).join(" ")));
      var td = el("td");
      if (m.learned) {
        var b = el("button", null, "Delete");
        b.addEventListener("click", function () {
          if (profile.sensors.some(function (s) { return s.model === k; })) { msg("cfgMsg", "bad", "Model " + k + " is used in the sensor table; remove those sensors first."); return; }
          if (!window.confirm("Delete learned model " + k + " from this browser?")) { return; }
          delete CATALOG[k]; var lib = libRead(); delete lib[k]; libWrite(lib); renderModels();
          logLine("i", "Deleted learned model " + k + ".");
        });
        td.appendChild(b);
      }
      tr.appendChild(td); tb.appendChild(tr);
    });
  }

  // ---- Learn panel ----
  var draft = null;
  function openLearn(det) {
    draft = proposeModel(det);
    if (CATALOG[draft.key] && !CATALOG[draft.key].learned) { draft.key = draft.key + "_2"; }
    $("learnBox").hidden = false;
    $("learnTitle").textContent = draft.label + " " + draft.serial + " at " + draft.address + " (" + (draft.mode === "concurrent" ? "C!" : "M!") + ", ttt " + draft.ttt + ")";
    $("learnLabel").value = draft.label; $("learnKey").value = draft.key; $("learnPrefix").value = draft.prefix;
    renderLearn([]);
    msg("scanMsg", "warn", draft.label + " is not a known model. Name its fields in the Learn panel and save.");
  }
  function closeLearn() { draft = null; $("learnBox").hidden = true; $("learnRows").textContent = ""; $("learnMsg").textContent = ""; }
  function syncDraft() {
    if (!draft) { return; }
    draft.label = $("learnLabel").value.trim(); draft.key = $("learnKey").value.trim(); draft.prefix = $("learnPrefix").value.trim();
  }
  function renderLearn(notes) {
    var tb = $("learnRows"); tb.textContent = "";
    $("learnRaw").textContent = "reading: " + draft.data;
    draft.fields.forEach(function (f, i) {
      var tr = el("tr");
      tr.appendChild(el("td", null, String(i + 1)));
      tr.appendChild(el("td", { "class": "mono" }, f.seen.join(", ")));
      var tdN = el("td"), inN = el("input", { type: "text", size: "13", "class": "mono" }); inN.value = f.name;
      inN.addEventListener("input", function () { f.name = inN.value.trim(); check(); });
      tdN.appendChild(inN); tr.appendChild(tdN);
      var tdB = el("td"), sB = el("select");
      [1, 2, 3, 4].forEach(function (b) { var o = el("option", { value: String(b) }, String(b)); if (b === f.bytes) { o.selected = true; } sB.appendChild(o); });
      sB.addEventListener("change", function () { f.bytes = parseInt(sB.value, 10); check(); });
      tdB.appendChild(sB); tr.appendChild(tdB);
      var tdS = el("td"), cS = el("input", { type: "checkbox" }); cS.checked = !!f.signed;
      cS.addEventListener("change", function () { f.signed = cS.checked; check(); });
      tdS.appendChild(cS); tr.appendChild(tdS);
      var tdD = el("td"), sD = el("select");
      [1, 10, 100, 1000, 10000].forEach(function (d) { var o = el("option", { value: String(d) }, String(d)); if (d === f.div) { o.selected = true; } sD.appendChild(o); });
      sD.title = "Printed with " + f.decimals + " decimals: DATACONV drops the point, so divide by " + Math.pow(10, f.decimals);
      sD.addEventListener("change", function () { f.div = parseInt(sD.value, 10); check(); });
      tdD.appendChild(sD); tr.appendChild(tdD);
      tr.appendChild(el("td", { "class": "mono preview" }, ""));
      tb.appendChild(tr);
    });
    check(notes);
  }
  var learnNotes = [];
  function check(notes) {
    if (notes) { learnNotes = notes; }
    syncDraft();
    var rows = $("learnRows").children;
    draft.fields.forEach(function (f, i) {
      var last = f.seen[f.seen.length - 1], raw = Math.round(last * Math.pow(10, f.decimals));
      var pv = rows[i].querySelector(".preview"); pv.textContent = String(raw / f.div); pv.title = raw + " / " + f.div;
    });
    var c = checkModel(draft), box = $("learnMsg"); box.textContent = "";
    learnNotes.concat(c.warnings).forEach(function (w) { box.appendChild(el("div", { "class": "msg warn" }, w)); });
    c.errors.forEach(function (e) { box.appendChild(el("div", { "class": "msg bad" }, e)); });
    draft.fields.forEach(function (f) { if (f.div !== Math.pow(10, f.decimals)) { box.appendChild(el("div", { "class": "msg warn" }, f.name + ": divisor " + f.div + " but printed with " + f.decimals + " decimals (expected " + Math.pow(10, f.decimals) + ").")); } });
    $("learnSave").disabled = c.errors.length > 0;
  }
  ["learnLabel", "learnKey", "learnPrefix"].forEach(function (id) { $(id).addEventListener("input", function () { check(); }); });
  $("learnCancel").addEventListener("click", function () { closeLearn(); msg("scanMsg", "", ""); });
  $("learnAgain").addEventListener("click", function () {
    if (busy || !client || !draft) { return; }
    busy = true; updateButtons();
    var o = opts(), d = draft;
    testRead(client, d.address, d.mode === "concurrent" ? "C" : "M", o.sensorTimeoutMs).then(function (r) {
      if (draft !== d) { return; }
      if (!r.ok) { renderLearn(learnNotes.concat(["Second reading failed: " + r.note])); return; }
      var notes = addReading(d, r.data);
      logLine("i", "Learn: reading " + d.fields[0].seen.length + ": " + r.data + (notes.length ? " (" + notes.join(" ") + ")" : ", consistent"));
      renderLearn(notes);
    }, function (e) { msg("scanMsg", "bad", e.message); }).then(function () { busy = false; updateButtons(); });
  });
  $("learnSave").addEventListener("click", function () {
    if (!draft) { return; }
    syncDraft();
    if (checkModel(draft).errors.length) { return; }
    if (CATALOG[draft.key] && CATALOG[draft.key].learned && !window.confirm("Replace the learned model " + draft.key + "?")) { return; }
    var d = draft, key = registerModel(d);
    libSave([key]);
    scanRes.forEach(function (r) { if (r.present && r.id && r.id.model === d.idModel) { r.catalogModel = key; } });
    var entry = { address: d.address, model: key, mode: d.mode, serial: d.serial, ttt: d.ttt, values: d.fields.length };
    var added = false;
    if (d.address >= 1 && d.address <= maxAddress()) { putSensor(entry); added = true; }
    closeLearn(); renderModels(); renderScanBox(); refresh();
    msg("scanMsg", "ok", "Saved model " + key + " (DATACONV " + CATALOG[key].dataconv + ", " + CATALOG[key].bytes + " bytes)" + (added ? " and added the sensor at " + d.address + "." : ". Give the sensor an address in 1-" + maxAddress() + " to use it.") + " Sensors of this model are now recognized.");
  });

  // ---- Sensor table (= the config's sensor list) ----
  function freeAddresses() {
    var used = {}; profile.sensors.forEach(function (s) { used[s.address] = true; });
    var out = []; for (var a = 1; a <= maxAddress(); a++) { if (!used[a]) { out.push(a); } }
    return out;
  }
  function renderSensors() {
    var tb = $("sensorRows"); tb.textContent = "";
    profile.sensors.sort(function (a, b) { return a.address - b.address; });
    $("emptyNote").hidden = profile.sensors.length > 0;
    var free = freeAddresses();
    profile.sensors.forEach(function (s, idx) {
      var tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, String(s.address)));
      var cat = CATALOG[s.model];
      tr.appendChild(el("td", { "class": "mono" }, (cat ? cat.label : s.model) + (s.serial ? " " + s.serial : "")));
      var tdR = el("td"), selR = el("select");
      [["concurrent", "C!"], ["sequential", "M!"]].forEach(function (m) { var o = el("option", { value: m[0] }, m[1]); if (m[0] === s.mode) { o.selected = true; } selR.appendChild(o); });
      selR.addEventListener("change", function () { s.mode = selR.value; refresh(); });
      tdR.appendChild(selR); tr.appendChild(tdR);
      tr.appendChild(el("td", { "class": "num" }, s.ttt !== undefined ? String(s.ttt) : "-"));
      tr.appendChild(el("td", { "class": "num" }, s.values !== undefined ? String(s.values) : "-"));
      var tdA = el("td", { "class": "rowAct" });
      if (true) {
        var sel = el("select");
        free.forEach(function (a) { sel.appendChild(el("option", { value: String(a) }, String(a))); });
        sel.appendChild(el("option", { value: "0" }, "0 (factory)"));
        var b = el("button", null, "Set");
        b.addEventListener("click", function () { changeAddress(s.address, parseInt(sel.value, 10)); });
        tdA.appendChild(sel); tdA.appendChild(b);
      }
      tr.appendChild(tdA);
      var tdX = el("td"), rm = el("button", null, "x");
      rm.title = "Remove from config (does not touch the sensor)";
      rm.addEventListener("click", function () { profile.sensors.splice(idx, 1); renderSensors(); refresh(); });
      tdX.appendChild(rm); tr.appendChild(tdX);
      tb.appendChild(tr);
    });
    var ns = $("nextAddr"), keep = ns.value; ns.textContent = "";
    ns.appendChild(el("option", { value: "auto" }, free.length ? "auto (" + free[0] + ")" : "none free"));
    free.forEach(function (a) { ns.appendChild(el("option", { value: String(a) }, String(a))); });
    if (keep && Array.prototype.some.call(ns.options, function (o) { return o.value === keep; })) { ns.value = keep; }
    updateButtons();
  }
  function putSensor(entry) {
    profile.sensors = profile.sensors.filter(function (s) { return s.address !== entry.address; });
    profile.sensors.push(entry);
    renderSensors(); refresh();
  }

  $("tdcMin").addEventListener("input", function () { profile.tdcMinutes = parseFloat($("tdcMin").value); refresh(); });
  $("warmup").addEventListener("input", function () { profile.warmupMs = parseInt($("warmup").value, 10); refresh(); });

  function refresh() {
    gen = generateConfig(profile);
    var eb = $("genErrors"); eb.textContent = "";
    if (gen.errors.length > 0) {
      gen.errors.forEach(function (e) { eb.appendChild(el("div", { "class": "msg bad" }, e)); });
      $("genBody").hidden = true; updateButtons(); return;
    }
    $("genBody").hidden = false;
    $("chips").textContent = "config " + gen.configId + ", payload " + gen.budget.bytes + "/" + gen.budget.limit + " B, slots " + gen.budget.slotsUsed + "/" + gen.budget.slotLimit;
    var wb = $("genWarnings"); wb.textContent = "";
    gen.warnings.forEach(function (w) { wb.appendChild(el("div", { "class": "msg warn" }, w)); });
    $("cmdList").textContent = gen.commands.join("\n");
    $("sampleHex").textContent = gen.sampleUplink;
    $("formatterText").value = gen.formatter;
    $("fmtChanges").textContent = String(gen.formatterInfo.changes.length);
    var fl = $("fmtChangeList"); fl.textContent = "";
    gen.formatterInfo.changes.forEach(function (ch) { fl.appendChild(el("li", { "class": "mono" }, ch)); });
    updateButtons();
  }
  $("copyCmds").addEventListener("click", function () { copyText(gen.commands.join("\n"), $("copyCmds")); });
  $("copyFormatter").addEventListener("click", function () { copyText(gen.formatter, $("copyFormatter")); });
  $("downloadFormatter").addEventListener("click", function () { download("sdi12-ttn-formatter.js", gen.formatter, "text/javascript"); });

  // ---- Export configured sensors ----
  var fwVersion = "";
  function nodeInfo() {
    var d = new Date(), pad = function (n) { return ("0" + n).slice(-2); };
    return { name: $("nodeName").value.trim(), id: $("nodeId").value.trim(), site: $("site").value.trim(), firmware: fwVersion,
             date: d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) };
  }
  function exportName(ext) {
    var n = nodeInfo();
    return ((n.name || n.id || "sdi12-node").replace(/[^A-Za-z0-9_.-]+/g, "_")) + "-" + n.date.slice(0, 10) + "." + ext;
  }
  function canExport() {
    if (!gen || gen.errors.length) { msg("cfgMsg", "bad", "Nothing to export: fix the config first."); return false; }
    var miss = [];
    if (!$("nodeName").value.trim()) { miss.push("node name"); }
    if (!$("nodeId").value.trim()) { miss.push("DevEUI (connect over BLE to fill it, or type it)"); }
    if (miss.length) { msg("cfgMsg", "warn", "Exported without " + miss.join(" and ") + "."); }
    return true;
  }
  $("exportCsv").addEventListener("click", function () {
    if (!canExport()) { return; }
    download(exportName("csv"), deploymentCsv(profile, gen, nodeInfo()), "text/csv");
    logLine("i", "Exported " + profile.sensors.length + " sensors to CSV (config " + gen.configId + ").");
  });
  $("exportFormatter").addEventListener("click", function () {
    if (!canExport()) { return; }
    download(exportName("js").replace(/\.js$/, "-formatter.js"), gen.formatter, "text/javascript");
    logLine("i", "Exported node formatter (" + (gen.formatterInfo.changes.join(" | ") || "no changes from the master") + ").");
  });
  $("exportSheet").addEventListener("click", function () {
    if (!canExport()) { return; }
    download(exportName("html"), deploymentSheet(profile, gen, nodeInfo()), "text/html");
    logLine("i", "Exported printable sheet (config " + gen.configId + "). Open it and use Print / Save as PDF.");
  });

  $("saveProfile").addEventListener("click", function () {
    download("sdi12-profile.json", JSON.stringify({ tdcMinutes: profile.tdcMinutes, warmupMs: profile.warmupMs, sensors: profile.sensors,
      models: exportModels(profile.sensors.map(function (s) { return s.model; })) }, null, 2), "application/json");
  });
  $("loadProfileBtn").addEventListener("click", function () { $("loadProfile").click(); });
  $("loadProfile").addEventListener("change", function () {
    var f = $("loadProfile").files[0]; if (!f) { return; }
    var r = new FileReader();
    r.onload = function () {
      try {
        var j = JSON.parse(r.result);
        if (!Array.isArray(j.sensors)) { throw new Error("no sensors list"); }
        var got = importModels(j.models || {});
        if (got.length) { libSave(got); renderModels(); logLine("i", "Profile brought learned models: " + got.join(", ") + "."); }
        var unknown = j.sensors.filter(function (s) { return !CATALOG[s.model]; }).map(function (s) { return s.model; });
        if (unknown.length) { throw new Error("unknown sensor models " + unknown.join(", ") + " (the profile does not include them)"); }
        profile = { tdcMinutes: j.tdcMinutes || 20, warmupMs: j.warmupMs !== undefined ? j.warmupMs : 5000, sensors: j.sensors };
        $("tdcMin").value = profile.tdcMinutes; $("warmup").value = profile.warmupMs;
        renderSensors(); refresh(); msg("cfgMsg", "ok", "Profile loaded.");
      } catch (e) { msg("cfgMsg", "bad", "Could not load profile: " + e.message); }
    };
    r.readAsText(f); $("loadProfile").value = "";
  });

  // ---- Connection ----
  async function connect() {
    msg("fwMsg", "", ""); msg("scanMsg", "", ""); msg("cfgMsg", "", "");
    var ble = $("connBle").checked;
    busy = true; updateButtons();
    try {
      if (ble) {
        transport = new BleTransport(opts);
        transport.onDisconnect = function () { if (client) { client.markClosed(); } client = null; transport = null; setStatus("Disconnected."); updateButtons(); };
      } else { transport = new FakeNode({ requirePin: $("fakePin").checked, newSensorAt0: $("fakeNew").checked }); }
      client = new AtClient(transport, Object.assign(opts(), { log: logLine }));
      busKnown = {}; scanRes = []; renderScanBox();
      await transport.connect();
      if (ble && transport.device && transport.device.name && !$("nodeId").value.trim()) { $("nodeId").value = transport.device.name; }
      var base = ble ? "Connected (BLE)." : "Connected (fake node).";
      logLine("i", base); setStatus(base); fwText = "";
      if (!$("pin").value) {
        setStatus(base + " Nothing sent yet.");
        msg("scanMsg", "warn", "Connected. Nothing has been sent: enter the PIN and press Unlock (or Enter in the PIN box).");
      } else { await unlockAndRead(); }
    } catch (e) {
      client = null; transport = null; setStatus("Not connected.");
      msg("fwMsg", "bad", "Connect failed: " + e.message);
    } finally { busy = false; updateButtons(); }
  }
  // PIN first, then firmware, then the optional scan. Caller holds the busy flag.
  async function unlockAndRead() {
    applyOpts();
    var base = connStatus();
    var u = await client.unlock();
    if (u.ok === false) { setStatus(base + " PIN rejected."); msg("scanMsg", "bad", "The node rejected the PIN. Fix it and press Unlock."); return; }
    if (u.ok === null) { logLine("i", u.note + " Continuing."); }
    msg("scanMsg", "", "");
    var fw = await readFirmware(client);
    if (fw.version) { fwText = " FW v" + fw.version + "."; fwVersion = fw.version; }
    setStatus(connStatus() + (fw.version ? "" : " FW unknown."));
    if (fw.ok === false) { msg("fwMsg", "warn", "Firmware v" + fw.version + " < v1.3.0: DATACONV / sendD0=2 unsupported. Pushing will likely fail."); }
    if ($("autoScan").checked) { await runScan(); }
  }
  function unlockClicked() {
    if (busy || !client) { return; }
    busy = true; updateButtons();
    unlockAndRead().catch(function (e) { msg("scanMsg", "bad", e.message); }).then(function () { busy = false; updateButtons(); });
  }
  $("unlock").addEventListener("click", unlockClicked);
  $("pin").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); unlockClicked(); } });

  async function disconnect() {
    try { if (transport) { await transport.disconnect(); } } catch (e) { /* ignore */ }
    client = null; transport = null; logLine("i", "Disconnected."); setStatus("Disconnected."); updateButtons();
  }
  $("connect").addEventListener("click", connect);
  $("disconnect").addEventListener("click", disconnect);

  async function withBusy(fn) {
    if (busy || !client) { return; }
    busy = true; updateButtons(); applyOpts();
    try { await fn(); }
    catch (e) { msg("cfgMsg", "bad", e.message); }
    finally { busy = false; $("prog").hidden = true; $("scanProg").hidden = true; updateButtons(); }
  }
  // After a dropped link the client is gone: never report "Connected" again (a scan finishing after the drop calls this).
  function connStatus() { if (!client) { return "Disconnected."; } return (transport instanceof FakeNode ? "Connected (fake node)." : "Connected (BLE).") + fwText; }

  // ---- Scan bus: results are shown first; nothing enters the table until "Add to table" ----
  function renderScanBox() {
    var tb = $("scanRows"); tb.textContent = "";
    var found = scanRes.filter(function (r) { return r.present; });
    $("scanBox").hidden = found.length === 0;
    found.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, String(r.address)));
      tr.appendChild(el("td", { "class": "mono" }, (r.catalogModel ? CATALOG[r.catalogModel].label : "? " + r.id.model) + " " + r.id.serial));
      tr.appendChild(el("td", null, r.mode === "concurrent" ? "C!" : (r.mode === "sequential" ? "M! only" : "none")));
      tr.appendChild(el("td", { "class": "num" }, r.ttt !== undefined ? String(r.ttt) : "-"));
      var n = r.values !== undefined ? String(r.values) : "-";
      if (r.declared !== undefined && r.declared !== r.values) { n += " (" + r.declared + ")"; }
      tr.appendChild(el("td", { "class": "num" }, n));
      var tdL = el("td");
      if (!r.catalogModel && r.mode && r.data) {
        var lb = el("button", { "class": "learnBtn" }, "Learn");
        lb.addEventListener("click", function () { openLearn(r); });
        tdL.appendChild(lb);
      }
      tr.appendChild(tdL);
      if (r.address < 1 || r.address > maxAddress() || !r.catalogModel || !r.mode) { tr.style.opacity = r.catalogModel || !r.mode ? ".6" : "1"; }
      tb.appendChild(tr);
    });
    updateButtons();
  }
  $("dismissScan").addEventListener("click", function () { scanRes = []; renderScanBox(); });
  $("useScan").addEventListener("click", function () {
    var add = sensorsFromDetection(scanRes);
    var clash = add.filter(function (e) {
      return profile.sensors.some(function (s) { return s.address === e.address && s.serial !== e.serial; });
    });
    if (clash.length && !window.confirm("Replace the existing table entries at address " + clash.map(function (e) { return e.address; }).join(", ") + " with the scanned sensors (different serials)?")) { return; }
    add.forEach(function (e) { profile.sensors = profile.sensors.filter(function (s) { return s.address !== e.address; }); profile.sensors.push(e); });
    scanRes = []; renderScanBox(); renderSensors(); refresh();
    msg("scanMsg", "ok", "Added " + add.length + " sensor" + (add.length === 1 ? "" : "s") + " to the table" + (clash.length ? " (replaced " + clash.length + ")" : "") + ".");
  });

  // ---- Scan bus ----
  async function runScan() {
    var list = parseAddressList($("probeList").value);
    msg("scanMsg", "", "");
    if (list.length === 0) { msg("scanMsg", "bad", "Addresses must be 0-9, e.g. 0-9 or 1,3."); return; }
    var sp = $("scanProg"), o = opts();
    try {
      applyOpts();
      var res = await detectSensors(client, list, o.sensorTimeoutMs, function (i, n, addr) {
        sp.hidden = false; sp.max = n; sp.value = i;
        if (addr !== null && addr !== undefined) { setStatus("Probing " + addr + " (" + (i + 1) + "/" + n + ")..."); }
      }, o.idTimeoutMs);
      setStatus(connStatus());
      var found = res.filter(function (r) { return r.present; });
      var usable = sensorsFromDetection(res);
      res.forEach(function (r) { busKnown[r.address] = r.present; });
      scanRes = res; renderScanBox();
      var notes = [];
      found.forEach(function (r) {
        if (r.address < 1 || r.address > maxAddress()) { notes.push(r.address + ": " + r.id.serial + " is outside 1-" + maxAddress() + ", use Address new sensor"); }
        else if (!r.catalogModel) { notes.push(r.address + ": " + r.id.model + " not in catalog" + (r.mode ? ", press Learn" : " and unreadable, skipped")); }
        else if (!r.mode) { notes.push(r.address + ": no read mode worked, skipped"); }
      });
      msg("scanMsg", usable.length ? "ok" : "warn", found.length + " answered (" + found.map(function (r) { return r.address; }).join(",") + "); " + usable.length + " usable." + (usable.length ? " Review, then Add to table." : "") + (notes.length ? " " + notes.join("; ") + "." : ""));
    } catch (e) { setStatus(connStatus()); msg("scanMsg", "bad", "Scan stopped: " + e.message); }
    finally { sp.hidden = true; }
  }
  $("btnScan").addEventListener("click", function () {
    if (busy || !client) { return; }
    busy = true; updateButtons();
    runScan().then(function () { busy = false; updateButtons(); });
  });

  // ---- Address new sensor: found at 0 -> next free address -> verified -> added to the table ----
  function commissionNext() {
    if (busy || !client) { return; }
    var free = freeAddresses();
    if (free.length === 0) { msg("scanMsg", "bad", "All addresses 1-" + maxAddress() + " are in the table."); return; }
    var pick = $("nextAddr").value;
    var cands = pick === "auto" ? free : [parseInt(pick, 10)];
    busy = true; updateButtons(); applyOpts();
    var o = opts();
    (async function () {
      try {
        msg("scanMsg", "", "");
        setStatus("Looking for a sensor at address 0...");
        var r0 = await tryCfgdev(client, "AT+CFGDEV=0I!,0", o.idTimeoutMs);
        var id0 = r0 ? parseId(r0.reply, 0) : null;
        if (!id0) { msg("scanMsg", "warn", "Nothing answers at address 0. Wire a new sensor (factory address 0), or use Scan bus for sensors that already have an address."); return; }
        var res = null, to = null;
        for (var i = 0; i < cands.length; i++) {
          to = cands[i];
          setStatus("Setting address 0 -> " + to + " (" + id0.serial + ")...");
          res = await readdressSensor(client, 0, to, o.idTimeoutMs, o.sensorTimeoutMs, { before: id0, skipFreeCheck: busKnown[to] === false, checkOld: false });
          if (res.ok || !/already answers/.test(res.note) || pick !== "auto") { break; }
          busKnown[to] = true;
        }
        if (!res.ok) { msg("scanMsg", "bad", res.note); return; }
        busKnown[to] = true;
        var cat = CATALOG[findCatalogModel(res.id.model)];
        var entry = null, text = id0.serial + " is now address " + to + ".";
        if (!cat) {
          setStatus("Reading the unknown sensor at " + to + "...");
          var det = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs, res.id);
          if (det.mode) { msg("scanMsg", "", ""); openLearn(det); setStatus(connStatus()); return; }
          text += " Model " + res.id.model + " is not in the catalog and no read mode worked, so it cannot be learned.";
        }
        else if (cat.verified && !$("testRead").checked) {
          entry = { address: to, model: findCatalogModel(res.id.model), mode: "concurrent", serial: res.id.serial, ttt: cat.ttt, values: cat.returns.length };
          text += " Added (catalog defaults: C!, ttt " + cat.ttt + ", " + cat.returns.length + " values; not test-read).";
        } else {
          setStatus("Testing the sensor at " + to + "...");
          var fresh = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs, res.id);
          var es = sensorsFromDetection([fresh]);
          if (es.length) { entry = es[0]; text += " Added (" + (entry.mode === "concurrent" ? "C!" : "M!") + ", ttt " + entry.ttt + ", " + entry.values + " values)."; }
          else { text += " No read mode worked, so it was not added."; }
        }
        if (entry) { putSensor(entry); text += " Wire the next sensor and press the button again, or go to Config."; }
        msg("scanMsg", entry ? "ok" : "warn", text);
      } catch (e) { msg("scanMsg", "bad", "Stopped: " + e.message + (/Not connected/.test(e.message) ? " The sensor may already have its new address: reconnect and Scan bus." : "")); }
      finally { setStatus(connStatus()); busy = false; updateButtons(); }
    })();
  }
  $("btnNext").addEventListener("click", commissionNext);

  // Re-address a sensor already in the table.
  function changeAddress(from, to) {
    if (busy || !client) { return; }
    if (!window.confirm("Set address " + from + " -> " + to + "?\nOnly ONE sensor may be at " + from + ". All sensors answering there change together.")) { return; }
    busy = true; updateButtons(); applyOpts();
    var o = opts();
    (async function () {
      try {
        msg("scanMsg", "", "");
        setStatus("Setting address " + from + " -> " + to + "...");
        var res = await readdressSensor(client, from, to, o.idTimeoutMs, o.sensorTimeoutMs);
        if (!res.ok) { msg("scanMsg", "bad", res.note); return; }
        var fresh = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs, res.id);
        profile.sensors = profile.sensors.filter(function (s) { return s.address !== from; });
        var entries = sensorsFromDetection([fresh]);
        if (entries.length) { putSensor(entries[0]); } else { renderSensors(); refresh(); }
        if (to === 0) { busKnown[0] = true; }
        msg("scanMsg", res.stillAtOld ? "warn" : "ok", res.serial + " now at " + to + (to === 0 ? " (factory default); removed from the table" : "") + "." + (res.note ? " " + res.note : ""));
      } catch (e) { msg("scanMsg", "bad", "Address change stopped: " + e.message + (/Not connected/.test(e.message) ? " The sensor may already have its new address: reconnect and Scan bus." : "")); }
      finally { setStatus(connStatus()); busy = false; updateButtons(); }
    })();
  }

  // ---- Read / push / verify ----
  var lastRows = [];
  function renderDiff(rows) {
    lastRows = rows; $("diffWrap").hidden = false;
    var s = summarize(rows);
    $("diffCounts").textContent = s.ok + " match, " + s.change + " differ, " + s.new + " to write, " + s.stale + " leftover";
    var tb = $("diffRows"); tb.textContent = "";
    var labels = { ok: "ok", change: "differs", "new": "to write", stale: "leftover" };
    rows.forEach(function (r) {
      if (r.status === "ok" && !$("showAll").checked) { return; }
      var tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, r.label));
      tr.appendChild(el("td", { "class": "mono" }, r.current === "" ? "(empty)" : r.current));
      tr.appendChild(el("td", { "class": "mono" }, r.desired));
      var td = el("td"); td.appendChild(el("span", { "class": "badge " + r.status }, labels[r.status])); tr.appendChild(td);
      tb.appendChild(tr);
    });
    if (!tb.children.length) { var t2 = el("tr"), d2 = el("td", { colspan: 4 }, "All match."); t2.appendChild(d2); tb.appendChild(t2); }
  }
  $("showAll").addEventListener("change", function () { renderDiff(lastRows); });
  function progress(done, total) { var p = $("prog"); p.hidden = false; p.max = total; p.value = done; }
  async function readAndDiff() { var st = await readNodeState(client, progress); var rows = diffState(st, gen.expected); renderDiff(rows); return rows; }

  $("btnRead").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff(), s = summarize(rows);
      msg("cfgMsg", s.ok === rows.length ? "ok" : "warn", s.ok === rows.length ? "Node matches the config." : "Node differs: " + (rows.length - s.ok) + " of " + rows.length + " settings" + (s.stale ? ", " + s.stale + " leftover (a push clears them)" : "") + ".");
    });
  });
  $("btnVerify").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff(), bad = rows.filter(function (r) { return r.status !== "ok"; });
      msg("cfgMsg", bad.length ? "bad" : "ok", bad.length ? bad.length + " of " + rows.length + " settings do not match." : "Verified: all " + rows.length + " settings match.");
    });
  });
  $("btnPush").addEventListener("click", function () {
    if (!window.confirm("Erase command slots 1-F and write the generated config?")) { return; }
    withBusy(async function () {
      var warnings = await pushCommands(client, gen.commands, function (done, total) { progress(done, total); });
      var rows = await readAndDiff(), bad = rows.filter(function (r) { return r.status !== "ok"; });
      var note = warnings.length ? " Node warnings: " + warnings.join(" | ") : "";
      msg("cfgMsg", bad.length ? "bad" : "ok", bad.length ? "Pushed " + gen.commands.length + " commands; " + bad.length + " settings do not read back." + note : "Pushed " + gen.commands.length + " commands. Read back: all " + rows.length + " match." + note);
    });
  });

  // ---- Console ----
  var hist = [], hpos = 0;
  function sendConsole() {
    var cmd = $("consoleInput").value.trim();
    if (!cmd || busy || !client) { return; }
    hist.push(cmd); hpos = hist.length; $("consoleInput").value = "";
    var t = parseFloat($("consoleTimeout").value), o = opts();
    var ms = t > 0 ? t * 1000 : (/!/.test(cmd) ? o.sensorTimeoutMs : o.timeoutMs);
    busy = true; updateButtons(); applyOpts();
    client.command(cmd, ms).then(function (r) { if (!r.ok) { logLine("i", "Node reported an error."); } },
      function (e) { logLine("!", e.message + " (no OK within " + Math.round(ms / 1000) + " s)"); })
      .then(function () { busy = false; updateButtons(); if (client) { $("consoleInput").focus(); } });
  }
  $("consoleSend").addEventListener("click", sendConsole);
  $("consoleInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); sendConsole(); }
    else if (e.key === "ArrowUp" && hist.length) { e.preventDefault(); hpos = Math.max(0, hpos - 1); this.value = hist[hpos]; }
    else if (e.key === "ArrowDown" && hist.length) { e.preventDefault(); hpos = Math.min(hist.length, hpos + 1); this.value = hpos === hist.length ? "" : hist[hpos]; }
  });
  $("clearLog").addEventListener("click", function () { $("log").textContent = ""; });
  $("copyLog").addEventListener("click", function () { copyText($("log").textContent, $("copyLog")); });

  // ---- Start ----
  renderModels(); renderSensors(); refresh(); updateButtons();
  window.__sdi12 = { get profile() { return profile; }, get transport() { return transport; } };
})();
