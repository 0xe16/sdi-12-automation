(function () {
  "use strict";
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
  var logScroll = 0;
  function logLine(dir, text) {
    var t = new Date().toTimeString().slice(0, 8);
    var log = $("log");
    log.appendChild(document.createTextNode(t + " " + dir + " " + text + "\n"));   // appending keeps a long log fast
    if (!logScroll) { logScroll = requestAnimationFrame(function () { logScroll = 0; log.scrollTop = log.scrollHeight; }); }
    if (window.__sdi12 && window.__sdi12.onLog) { window.__sdi12.onLog(t, dir, text); }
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
      chunk: parseInt($("chunk").value, 10) || 20, chunkDelay: parseInt($("chunkDelay").value, 10) || 0, lateMs: window.__testLateMs   // tests shorten it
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
    document.querySelectorAll("#cmdBtns button, #cmdCustom button").forEach(function (b) { b.disabled = !c || busy; });
    document.querySelectorAll("#scanRows .scanAct button, #scanRows .scanAct select").forEach(function (e) { e.disabled = !c || busy; });
    $("useScan").disabled = busy || sensorsFromDetection(scanRes).length === 0;
    $("btnNext").disabled = !c || busy || freeAddresses().length === 0;
    document.querySelectorAll("#sensorRows .rowAct button, #sensorRows .rowAct select").forEach(function (e) { e.disabled = !c || busy; });
    $("scanWhy").textContent = !c ? "Not connected. Press the node's button for 1-3 s, then Connect." : (busy ? "Busy." : "");
  }
  function syncConn() {
    var ble = $("connBle").checked;
    $("bleOpts").hidden = !ble; $("fakeOpts").hidden = ble;
  }
  $("connBle").addEventListener("change", syncConn); $("connFake").addEventListener("change", syncConn);
  if (!navigator.bluetooth) { $("connBle").disabled = true; $("connBle").parentNode.title = "Web Bluetooth needs Chrome or Edge"; }
  else { $("connBle").checked = true; $("connFake").checked = false; }
  syncConn();

  // ---- Sensor models: built-in + learned/hand-made, kept in this browser and inside saved configs ----
  var LIB_KEY = "sdi12.models";
  function libRead() { try { return JSON.parse(localStorage.getItem(LIB_KEY) || "{}"); } catch (e) { return {}; } }
  function libWrite(obj) { try { localStorage.setItem(LIB_KEY, JSON.stringify(obj)); } catch (e) { logLine("!", "Could not store sensor models in this browser: " + e.message); } }
  // Types learned from the practice node stay out of the browser's storage: its pretend sensors report the same
  // models as real ones, so names typed in practice would be used for real sensors (decided 2026-12-22).
  function libSave(keys) { var lib = libRead(), add = exportModels(keys); Object.keys(add).forEach(function (k) { if (!add[k].practice) { lib[k] = add[k]; } }); libWrite(lib); }
  // A real node is about to be used: forget the practice types, and the sensors in the table that use them.
  function dropPractice() {
    var gone = dropPracticeModels();
    if (!gone.length) { return; }
    importModels(libRead());   // a stored type that practice had replaced comes back
    var n = profile.sensors.length;
    profile.sensors = profile.sensors.filter(function (s) { return gone.indexOf(s.model) < 0; });
    if (draft && draft.practice) { closeLearn(); }
    renderModels(); renderSensors(); refresh();
    logLine("i", "Removed the practice sensor type" + (gone.length > 1 ? "s " : " ") + gone.join(", ") + (n > profile.sensors.length ? " and the practice sensors in the table" : "") + ".");
  }
  importModels(libRead());

  function fieldsText(m) { return m.fields.map(function (f) { return f.pad ? "pad" + f.bytes : f.name + ":" + (f.signed ? "i" : "u") + (8 * f.bytes) + (f.div > 1 ? "/" + f.div : ""); }).join(" "); }
  function renderModels() {
    var tb = $("modelRows"); tb.textContent = "";
    var keys = Object.keys(CATALOG);
    $("modelCount").textContent = String(keys.length);
    if (!keys.length) { var none = el("tr"); none.appendChild(el("td", { colspan: "5" }, "No sensor types yet. Learn one from a sensor (Scan bus, then Learn), make one by hand, or import a models file.")); tb.appendChild(none); }
    keys.forEach(function (k) {
      var m = CATALOG[k], tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, k));
      var how = m.learned ? (m.learnedFrom && /by hand/.test(m.learnedFrom.serial) ? "by hand" : "learned") + (m.learnedFrom ? " " + m.learnedFrom.date : "") + (m.edited ? ", edited " + m.edited : "") + (m.forced ? ", FORCE-SAVED" : "") + (m.practice ? ", practice only, not kept" : "") : "built-in";
      tr.appendChild(el("td", null, m.label + " (" + how + ")"));
      tr.appendChild(el("td", { "class": "mono" }, m.dataconv));
      tr.appendChild(el("td", { "class": "mono" }, fieldsText(m)));
      var td = el("td");
      if (m.learned) {
        var e = el("button", { "class": "editModel" }, "Edit");
        e.addEventListener("click", function () { openEditor(draftFromModel(k, false), "Edit model"); });
        td.appendChild(e);
        var b = el("button", null, "Delete");
        b.addEventListener("click", function () {
          if (profile.sensors.some(function (s) { return s.model === k; })) { msg("cfgMsg", "bad", "Model " + k + " is used in the sensor table; remove those sensors first."); return; }
          if (!window.confirm("Delete sensor model " + k + " from this browser?")) { return; }
          delete CATALOG[k]; var lib = libRead(); delete lib[k]; libWrite(lib); renderModels(); renderSensors();
          logLine("i", "Deleted sensor model " + k + ".");
        });
        td.appendChild(b);
      }   // Copy to edit removed (2026-12-04): Edit with a new key already saves a separate model.
      tr.appendChild(td); tb.appendChild(tr);
    });
  }
  $("newModel").addEventListener("click", function () { openEditor(blankDraft(), "New model (by hand)"); });

  // ---- Sensor models: import / save (decided 2026-12-07) ----
  // Save writes every model in this browser to one file. Import takes that file or any setup file (only its models
  // are added; the sensor table is left alone). A model with the same key but different contents asks first.
  $("exportModelsBtn").addEventListener("click", function () {
    var keys = Object.keys(CATALOG).filter(function (k) { return CATALOG[k].learned && !CATALOG[k].practice; });
    if (!keys.length) { msg("scanMsg", "warn", "No sensor models to save yet."); return; }
    var d = new Date(), day = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    download("sdi12-sensor-models-" + day + ".json", JSON.stringify({ kind: "sdi12-sensor-models", saved: day, models: exportModels(keys) }, null, 2), "application/json");
    msg("scanMsg", "ok", "Saved " + keys.length + " sensor model" + (keys.length === 1 ? "" : "s") + ": " + keys.join(", ") + ".");
    logLine("i", "Saved sensor models: " + keys.join(", ") + ".");
  });
  $("importModelsBtn").addEventListener("click", function () { $("importModelsFile").click(); });
  function brokenModels(all) { return Object.keys(all).filter(function (k) { return badModel(k, all[k]); }).map(function (k) { return k + " (" + badModel(k, all[k]) + ")"; }); }
  function importModelsFrom(j, name) {
    var all = Object.assign(Array.isArray(j.sensors) ? legacyModels(j) : {}, j.models || {});
    if (!Object.keys(all).length) { throw new Error("there are no sensor models in it"); }
    var broken = brokenModels(all), keys = Object.keys(all).filter(function (k) { return !badModel(k, all[k]); });
    if (!keys.length) { throw new Error("no usable sensor models: " + broken.join("; ")); }
    var mine = exportModels(Object.keys(CATALOG)), same = [], clash = [], fresh = [];
    keys.forEach(function (k) {
      if (!mine[k]) { fresh.push(k); return; }
      (sameModel(k, mine[k], all[k]) ? same : clash).push(k);
    });
    if (clash.length && !window.confirm("This browser already has a different " + clash.join(", ") + ".\n\nReplace " + (clash.length === 1 ? "it" : "them") + " with the one" + (clash.length === 1 ? "" : "s") + " in " + name + "? Sensors in the table that use " + (clash.length === 1 ? "it" : "them") + " will then send and decode differently.")) { clash = []; }
    var got = importModels(fresh.concat(clash).reduce(function (o, k) { o[k] = all[k]; return o; }, {}));
    if (got.length) { libSave(got); renderModels(); renderSensors(); refresh(); }
    var parts = [];
    if (got.length) { parts.push("Added " + got.join(", ") + "."); }
    if (same.length) { parts.push("Already here: " + same.join(", ") + "."); }
    var skipped = keys.filter(function (k) { return got.indexOf(k) < 0 && same.indexOf(k) < 0; });
    if (skipped.length) { parts.push("Kept your own " + skipped.join(", ") + "."); }
    if (broken.length) { parts.push("Not usable: " + broken.join("; ") + "."); }
    msg("scanMsg", got.length && !broken.length ? "ok" : "warn", "Imported sensor models from " + name + ". " + parts.join(" "));
    logLine("i", "Imported sensor models from " + name + ": " + (got.join(", ") || "none new") + ".");
  }
  $("importModelsFile").addEventListener("change", function () {
    var f = $("importModelsFile").files[0]; if (!f) { return; }
    var r = new FileReader();
    r.onload = function () {
      try { importModelsFrom(JSON.parse(r.result), f.name); }
      catch (e) { msg("scanMsg", "bad", "Could not import sensor models from " + f.name + ": " + e.message); }
    };
    r.readAsText(f); $("importModelsFile").value = "";
  });

  // ---- Model editor: learn from a reading, edit a saved model, or make one by hand ----
  var draft = null, learnNotes = [];
  function openLearn(det) {
    var d = proposeModel(det); d.practice = transport instanceof FakeNode;
    if (CATALOG[d.key] && !CATALOG[d.key].learned) { d.key = d.key + "_2"; }
    openEditor(d, "Learn new model");
    msg("scanMsg", "warn", d.label + " is not a known model. Name its fields in the model editor and save.");
  }
  function openEditor(d, title) {
    draft = d; learnNotes = [];
    $("learnBox").hidden = false;
    $("learnMode").textContent = title;
    $("learnTitle").textContent = d.manual ? (d.editing ? d.key : "") : d.label + " " + d.serial + " at " + d.address + " (" + (d.mode === "concurrent" ? "C!" : "M!") + ", ttt " + d.ttt + ")";
    $("learnLabel").value = d.label; $("learnKey").value = d.key; $("learnPrefix").value = d.prefix;
    $("learnIdModel").value = d.idModel || ""; $("learnTtt").value = d.ttt !== undefined ? d.ttt : 1;
    $("learnSave").textContent = d.manual ? "Save model" : "Save model + add sensor";
    renderLearn();
    $("learnBox").scrollIntoView({ block: "nearest" });
  }
  function closeLearn() { draft = null; $("learnBox").hidden = true; $("learnRows").textContent = ""; $("learnMsg").textContent = ""; }
  function syncDraft() {
    if (!draft) { return; }
    draft.label = $("learnLabel").value.trim(); draft.key = $("learnKey").value.trim(); draft.prefix = $("learnPrefix").value.trim();
    draft.idModel = $("learnIdModel").value.trim(); draft.ttt = parseFloat($("learnTtt").value);
  }
  function renderLearn(notes) {
    if (notes) { learnNotes = notes; }
    var tb = $("learnRows"); tb.textContent = "";
    $("learnRaw").textContent = draft.data ? "reading: " + draft.data : (draft.manual ? "No reading: fields are entered by hand." : "");
    $("learnAgain").hidden = !(draft.address !== undefined && !draft.manual);
    draft.fields.forEach(function (f, i) {
      var tr = el("tr");
      tr.appendChild(el("td", null, String(i + 1)));
      tr.appendChild(el("td", { "class": "mono" }, (f.seen || []).join(", ") || "-"));
      var tdN = el("td");
      if (f.pad) { tdN.appendChild(el("span", { "class": "muted" }, "(padding)")); }
      else {
        var inN = el("input", { type: "text", size: "13", "class": "mono" }); inN.value = f.name;
        inN.addEventListener("input", function () { f.name = inN.value.trim(); check(); });
        tdN.appendChild(inN);
      }
      tr.appendChild(tdN);
      var tdB = el("td"), sB = el("select");
      [1, 2, 3, 4].forEach(function (b) { var o = el("option", { value: String(b) }, String(b)); if (b === f.bytes) { o.selected = true; } sB.appendChild(o); });
      sB.addEventListener("change", function () { f.bytes = parseInt(sB.value, 10); check(); });
      tdB.appendChild(sB); tr.appendChild(tdB);
      var tdS = el("td");
      if (!f.pad) {
        var cS = el("input", { type: "checkbox" }); cS.checked = !!f.signed;
        cS.addEventListener("change", function () { f.signed = cS.checked; check(); });
        tdS.appendChild(cS);
      }
      tr.appendChild(tdS);
      var tdD = el("td");
      if (!f.pad) {
        var sD = el("select");
        [1, 10, 100, 1000, 10000].forEach(function (d) { var o = el("option", { value: String(d) }, String(d)); if (d === f.div) { o.selected = true; } sD.appendChild(o); });
        if (f.seen && f.seen.length) { sD.title = "Printed with " + f.decimals + " decimals: DATACONV drops the point, so divide by " + Math.pow(10, f.decimals); }
        sD.addEventListener("change", function () { f.div = parseInt(sD.value, 10); check(); });
        tdD.appendChild(sD);
      }
      tr.appendChild(tdD);
      tr.appendChild(el("td", { "class": "mono preview" }, ""));
      var tdX = el("td"), x = el("button", { title: "Remove this field" }, "x");
      x.addEventListener("click", function () { draft.fields.splice(i, 1); renderLearn(); });
      tdX.appendChild(x); tr.appendChild(tdX);
      tb.appendChild(tr);
    });
    check();
  }
  $("learnAddField").addEventListener("click", function () {
    if (!draft) { return; }
    draft.fields.push({ name: "value" + (draft.fields.length + 1), bytes: 2, signed: true, div: 1, decimals: 0, seen: [] });
    renderLearn();
  });
  $("learnAddPad").addEventListener("click", function () { if (draft) { draft.fields.push({ pad: true, bytes: 2, seen: [] }); renderLearn(); } });
  function check() {
    syncDraft();
    var rows = $("learnRows").children;
    draft.fields.forEach(function (f, i) {
      var pv = rows[i].querySelector(".preview"), sb = rows[i].querySelector("select");
      if (sb && !f.pad) { sb.title = "Largest value: " + fieldMaxText(f); }
      if (f.pad) { pv.textContent = ""; return; }
      var maxT = "max " + fieldMaxText(f);   // largest value these bytes hold (decided 2026-12-04)
      if (!f.seen || !f.seen.length) { pv.textContent = maxT; pv.title = ""; return; }
      var last = f.seen[f.seen.length - 1], raw = Math.round(last * Math.pow(10, f.decimals));
      pv.textContent = String(raw / f.div) + " (" + maxT + ")"; pv.title = raw + " / " + f.div;
    });
    var c = checkModel(draft), box = $("learnMsg"); box.textContent = "";
    if (draft.editing && draft.key !== draft.originalKey) { c.warnings.push("Key changed: this saves a new model " + draft.key + "; " + draft.originalKey + " stays as it is."); }
    if (draft.editing && profile.sensors.some(function (s) { return s.model === draft.originalKey; })) { c.warnings.push("Sensors in the table use this model: the commands and formatter will change when you save."); }
    learnNotes.concat(c.warnings).forEach(function (w) { box.appendChild(el("div", { "class": "msg warn" }, w)); });
    c.errors.forEach(function (e) { box.appendChild(el("div", { "class": "msg bad" }, e)); });
    draft.fields.forEach(function (f) { if (!f.pad && f.seen && f.seen.length && f.div !== Math.pow(10, f.decimals)) { box.appendChild(el("div", { "class": "msg warn" }, f.name + ": divisor " + f.div + " but printed with " + f.decimals + " decimals (expected " + Math.pow(10, f.decimals) + ").")); } });
    $("learnSave").disabled = c.errors.length > 0;
    $("learnForce").hidden = c.errors.length === 0;
    $("learnForce").disabled = !draft.key;
    return c;
  }
  ["learnLabel", "learnKey", "learnPrefix", "learnIdModel", "learnTtt"].forEach(function (id) { $(id).addEventListener("input", function () { check(); }); });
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
  function saveDraft(force) {
    if (!draft) { return; }
    syncDraft();
    var c = checkModel(draft);
    if (c.errors.length && !force) { return; }
    if (force && !window.confirm("Force-save " + draft.key + " with these problems?\n\n- " + c.errors.join("\n- ") + "\n\nThe node or the formatter may not decode this sensor correctly.")) { return; }
    var exists = CATALOG[draft.key] && CATALOG[draft.key].learned;
    if (exists && !(draft.editing && draft.key === draft.originalKey) && !window.confirm("Replace the saved model " + draft.key + "?")) { return; }
    draft.forced = force && c.errors.length ? new Date().toISOString().slice(0, 10) : undefined;
    var d = draft, key = registerModel(d);
    libSave([key]);
    if (force && c.errors.length) { logLine("!", "Force-saved model " + key + " despite: " + c.errors.join(" | ")); }
    scanRes.forEach(function (r) { if (r.present && r.id && d.idModel && r.id.model === d.idModel) { r.catalogModel = key; if (!r.mode) { r.mode = "concurrent"; r.ttt = d.ttt; r.values = d.fields.filter(function (f) { return !f.pad; }).length; } } });
    var added = false;
    if (!d.manual && d.address >= 1 && d.address <= maxAddress()) {
      putSensor({ address: d.address, model: key, mode: d.mode, serial: d.serial, ttt: d.ttt, values: d.fields.filter(function (f) { return !f.pad; }).length });
      added = true;
    }
    closeLearn(); renderModels(); renderScanBox(); renderSensors(); refresh();
    var m = CATALOG[key];
    msg("scanMsg", force && c.errors.length ? "warn" : "ok", (d.editing ? (key === d.originalKey ? "Updated" : "Saved new") : "Saved") + " model " + key + " (DATACONV " + m.dataconv + ", " + m.bytes + " bytes)" +
      (added ? " and added the sensor at " + d.address + "." : (!d.manual && d.address !== undefined ? ". Give the sensor an address in 1-" + maxAddress() + " to use it." : ".")) +
      (d.idModel ? " Sensors reporting " + d.idModel + " are now recognized." : ""));
  }
  $("learnSave").addEventListener("click", function () { saveDraft(false); });
  $("learnForce").addEventListener("click", function () { saveDraft(true); });

  // ---- Sensor table (= the config's sensor list) ----
  function freeAddresses() {
    var used = {}; profile.sensors.forEach(function (s) { used[s.address] = true; });
    var out = []; for (var a = 1; a <= maxAddress(); a++) { if (!used[a]) { out.push(a); } }
    return out;
  }
  function modelSelect(current, onChange) {
    var sel = el("select");
    Object.keys(CATALOG).forEach(function (k) { var o = el("option", { value: k }, CATALOG[k].label + (CATALOG[k].learned ? " *" : "")); if (k === current) { o.selected = true; } sel.appendChild(o); });
    if (!CATALOG[current]) { var o2 = el("option", { value: current }, "? " + current); o2.selected = true; sel.appendChild(o2); }
    sel.addEventListener("change", function () { onChange(sel.value); });
    return sel;
  }
  function renderSensors() {
    var tb = $("sensorRows"); tb.textContent = "";
    profile.sensors.sort(function (a, b) { return a.address - b.address; });
    $("emptyNote").hidden = profile.sensors.length > 0;
    var free = freeAddresses();
    profile.sensors.forEach(function (s, idx) {
      var tr = el("tr");
      var tdAd = el("td");
      if (s.manual) {
        // Hand-added rows: the address is just a number in the config (nothing on the bus is changed).
        var sa = el("select");
        [s.address].concat(free).sort(function (a, b) { return a - b; }).forEach(function (a) { var o = el("option", { value: String(a) }, String(a)); if (a === s.address) { o.selected = true; } sa.appendChild(o); });
        sa.title = "Config address (hand-added row: does not change the sensor)";
        sa.addEventListener("change", function () { s.address = parseInt(sa.value, 10); renderSensors(); refresh(); });
        tdAd.appendChild(sa);
      } else { tdAd.className = "mono"; tdAd.textContent = String(s.address); }
      tr.appendChild(tdAd);
      var tdM = el("td");
      tdM.appendChild(modelSelect(s.model, function (k) { s.model = k; var m = CATALOG[k]; s.ttt = m.ttt; s.values = m.returns.length; renderSensors(); refresh(); }));
      tr.appendChild(tdM);
      var tdSer = el("td");
      var inS = el("input", { type: "text", size: "13", "class": "mono", placeholder: "serial" }); inS.value = s.serial || "";
      inS.addEventListener("input", function () { s.serial = inS.value.trim() || undefined; });
      tdSer.appendChild(inS); tr.appendChild(tdSer);
      var tdR = el("td"), selR = el("select");
      [["concurrent", "C!"], ["sequential", "M!"]].forEach(function (m) { var o = el("option", { value: m[0] }, m[1]); if (m[0] === s.mode) { o.selected = true; } selR.appendChild(o); });
      selR.addEventListener("change", function () { s.mode = selR.value; refresh(); });
      tdR.appendChild(selR); tr.appendChild(tdR);
      tr.appendChild(el("td", { "class": "num" }, s.ttt !== undefined ? String(s.ttt) : "-"));
      tr.appendChild(el("td", { "class": "num" }, s.values !== undefined ? String(s.values) : "-"));
      var tdA = el("td", { "class": "rowAct" });
      var sel = el("select");
      free.forEach(function (a) { sel.appendChild(el("option", { value: String(a) }, String(a))); });
      sel.appendChild(el("option", { value: "0" }, "0 (factory)"));
      var b = el("button", null, "Set");
      b.title = "Change the sensor's real SDI-12 address on the bus";
      b.addEventListener("click", function () { changeAddress(s.address, parseInt(sel.value, 10), null); });
      tdA.appendChild(sel); tdA.appendChild(b);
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
  $("addSensor").addEventListener("click", function () {
    var free = freeAddresses();
    if (!free.length) { msg("scanMsg", "bad", "All addresses 1-" + maxAddress() + " are in the table."); return; }
    var k = Object.keys(CATALOG)[0], m = CATALOG[k];
    if (!m) { msg("scanMsg", "bad", "No sensor types yet. Learn one from a sensor (Scan bus, then Learn) or make one with " + $("newModel").textContent + " first."); return; }
    profile.sensors.push({ address: free[0], model: k, mode: "concurrent", ttt: m.ttt, values: m.returns.length, manual: true });
    renderSensors(); refresh();
    logLine("i", "Added a sensor by hand at address " + free[0] + " (" + m.label + "). Pick the model, address and read mode in the table.");
  });

  $("tdcMin").addEventListener("input", function () { profile.tdcMinutes = parseFloat($("tdcMin").value); refresh(); });
  $("warmup").addEventListener("input", function () { profile.warmupMs = parseInt($("warmup").value, 10); refresh(); });

  function refresh() {
    gen = generateConfig(profile);
    var eb = $("genErrors"); eb.textContent = "";
    if (gen.errors.length > 0) {
      gen.errors.forEach(function (e) { eb.appendChild(el("div", { "class": "msg bad" }, e)); });
      if (gen.suggestion) {
        var sg = gen.suggestion;
        var box = el("div", { "class": "msg warn", id: "modeSuggestion" }, sg.text + " ");
        var apply = el("button", { type: "button", id: "applySuggestion" }, "Apply suggestion");
        apply.addEventListener("click", function () {
          profile.sensors.forEach(function (s) { s.mode = sg.modes[s.address]; });
          logLine("i", "Applied the read-mode suggestion: C! for " + (sg.concurrent.join(", ") || "none") + ", M! for " + sg.sequential.join(", ") + ".");
          renderSensors(); refresh();
        });
        box.appendChild(apply);
        eb.appendChild(box);
      }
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
  // Copy the node formatter instead of downloading it (decided 2026-12-07): same text as the .js export.
  $("copyDecoder").addEventListener("click", function () {
    if (!canExport()) { return; }
    copyText(gen.formatter, $("copyDecoder"));
    msg("cfgMsg", "ok", "Copied the node formatter. Paste it into this device's Uplink formatter (Custom JavaScript) in The Things Stack.");
    logLine("i", "Copied node formatter (config " + gen.configId + ").");
  });
  $("exportSheet").addEventListener("click", function () {
    if (!canExport()) { return; }
    download(exportName("html"), deploymentSheet(profile, gen, nodeInfo()), "text/html");
    logLine("i", "Exported printable sheet (config " + gen.configId + "). Open it and use Print / Save as PDF.");
  });

  // ---- Config files: Save file / Load file (one JSON file per config) ----
  function profileData() {
    return { tdcMinutes: profile.tdcMinutes, warmupMs: profile.warmupMs, sensors: profile.sensors,
             models: exportModels(profile.sensors.map(function (s) { return s.model; })) };
  }
  function applyConfig(c, label) {
    // A type this browser already has with other contents is only replaced after asking, as in Import (2026-12-22).
    var all = Object.assign(legacyModels(c), c.models || {}), broken = brokenModels(all), mine = exportModels(Object.keys(CATALOG));
    if (broken.length) { throw new Error("unusable sensor models: " + broken.join("; ")); }
    if (transport instanceof BleTransport && Object.keys(all).some(function (k) { return all[k].practice; })) { throw new Error("it was saved in practice mode, with pretend sensors"); }
    var clash = Object.keys(all).filter(function (k) { return mine[k] && !sameModel(k, mine[k], all[k]); });
    if (clash.length && !window.confirm("This browser already has a different " + clash.join(", ") + ".\n\nOK: replace it with the one in the file.\nCancel: keep yours. The setup then uses your version, so it may send and decode differently from the file.")) {
      clash.forEach(function (k) { delete all[k]; });
      label += " Kept your own " + clash.join(", ") + ".";
    }
    var got = importModels(all);
    if (got.length) { libSave(got); renderModels(); }
    var unknown = (c.sensors || []).filter(function (s) { return !CATALOG[s.model]; }).map(function (s) { return s.model; });
    if (unknown.length) { throw new Error("unknown sensor models " + unknown.join(", ") + " (not included)"); }
    profile = { tdcMinutes: c.tdcMinutes || 20, warmupMs: c.warmupMs !== undefined ? c.warmupMs : 5000, sensors: JSON.parse(JSON.stringify(c.sensors || [])) };
    $("tdcMin").value = profile.tdcMinutes; $("warmup").value = profile.warmupMs;
    if (c.nodeName !== undefined) { $("nodeName").value = c.nodeName; }
    if (c.site !== undefined) { $("site").value = c.site; }
    renderSensors(); refresh();
    msg("cfgMsg", c.forced ? "warn" : "ok", label + (got.length ? " Brought models: " + got.join(", ") + "." : "") + (c.forced ? " This config was force-saved with problems: " + c.forced.join(" | ") : "") +
      (gen.errors.length === 0 && c.id && gen.configId !== c.id ? " Note: it now generates config " + gen.configId + " (models changed since it was saved)." : ""));
  }
  $("saveProfile").addEventListener("click", function () {
    var force = gen && gen.errors.length > 0;
    if (force && !window.confirm("This config has problems:\n\n- " + gen.errors.join("\n- ") + "\n\nSave the file anyway?")) { return; }
    var d = profileData(), id = gen.errors.length === 0 ? gen.configId : "invalid";
    d.id = id; d.savedAt = new Date().toISOString(); d.nodeName = $("nodeName").value.trim(); d.site = $("site").value.trim(); if (force) { d.forced = gen.errors.slice(); }
    download(((d.nodeName || "sdi12-config").replace(/[^A-Za-z0-9_.-]+/g, "_")) + "-" + id + ".json", JSON.stringify(d, null, 2), "application/json");
    if (force) { logLine("!", "Force-saved config " + id + " despite: " + gen.errors.join(" | ")); }
    else { logLine("i", "Saved setup file (config " + id + ", " + profile.sensors.length + " sensors)."); }
  });
  $("loadProfileBtn").addEventListener("click", function () { $("loadProfile").click(); });
  $("loadProfile").addEventListener("change", function () {
    var f = $("loadProfile").files[0]; if (!f) { return; }
    var r = new FileReader();
    r.onload = function () {
      try {
        var j = JSON.parse(r.result);
        if (!Array.isArray(j.sensors)) { throw new Error("no sensors list"); }
        applyConfig(j, "Loaded " + f.name + (j.id ? " (config " + j.id + ")" : "") + ".");
      } catch (e) { msg("cfgMsg", "bad", "Could not load " + f.name + ": " + e.message); }
    };
    r.readAsText(f); $("loadProfile").value = "";
  });

  // ---- Connection ----
  // A Bluetooth drop: fail what is in flight, keep the device so it can be reconnected without the Bluetooth list.
  var lastBle = null, lastBleName = "";
  function bleDropped() {
    if (client) { client.markClosed(); }
    if (transport instanceof BleTransport) { lastBle = transport; }
    client = null; transport = null; setStatus("Disconnected."); updateButtons();
    clearDiff();
    if (window.__sdi12.onDisconnect) { window.__sdi12.onDisconnect(); }
  }
  // Connecting failed part-way: close the Bluetooth link too. Left open, the node would not advertise and would be
  // missing from the list next time.
  function giveUpLink() {
    var t = transport;
    if (client) { client.markClosed(); }
    client = null; transport = null;
    if (t instanceof BleTransport) { t.onDisconnect = null; t.disconnect().catch(function () { /* already closed */ }); }
  }
  // Reconnect to the node chosen before (its button turns Bluetooth back on), then PIN and firmware as on Connect.
  // Same result shape as connect(). Throws only when there is no earlier node to reconnect to.
  async function reconnectSame() {
    if (!lastBle) { throw new Error("No node to reconnect to: use Connect."); }
    var result = { ok: false, error: null, pin: null, fw: null };
    // Already connected (e.g. Reconnect pressed on a banner left over from an earlier drop): nothing to do.
    if (client && transport && transport.device && transport.device.gatt.connected) { result.ok = true; return result; }
    var wasBusy = busy;   // a guided step or a restart may hold the busy flag: leave it as it was
    busy = true; updateButtons();
    try {
      await lastBle.reconnect();
      transport = lastBle; transport.onDisconnect = bleDropped;
      client = new AtClient(transport, Object.assign(opts(), { log: logLine }));
      logLine("i", "Reconnected (BLE)."); setStatus("Connected (BLE)."); fwText = "";
      if ($("pin").value) { var u = await unlockAndRead(); result.pin = u.pin; result.fw = u.fw; }
      result.ok = !!client;
    } catch (e) {
      giveUpLink(); setStatus("Not connected.");
      logLine("i", "Reconnect failed: " + e.message);
      result.error = e.message;
    } finally { busy = wasBusy; updateButtons(); }
    return result;
  }
  // Returns { ok, error, pin: true|false|null (accepted / rejected / not sent), fw: readFirmware result } for the guided page.
  async function connect() {
    msg("fwMsg", "", ""); msg("scanMsg", "", ""); clearDiff();
    var ble = $("connBle").checked, result = { ok: false, error: null, pin: null, fw: null };
    busy = true; updateButtons(); fwVersion = "";
    try {
      if (ble) {
        dropPractice();
        transport = new BleTransport(opts);
        transport.onDisconnect = bleDropped;
      } else { transport = new FakeNode({ requirePin: $("fakePin").checked, newSensorAt0: $("fakeNew").checked }); }
      client = new AtClient(transport, Object.assign(opts(), { log: logLine }));
      busKnown = {}; scanRes = []; renderScanBox();
      await transport.connect();
      if (ble) { lastBle = transport; }   // Reconnect goes to this node (never to a node chosen earlier)
      // The DevEUI is the Bluetooth name. Another node than last time: its ID replaces the old one, which would
      // otherwise end up on the new node's paperwork. The same node keeps an ID typed by hand.
      var devName = ble && transport.device && transport.device.name;
      if (devName) {
        var idBox = $("nodeId");
        if (!idBox.value.trim() || (lastBleName && lastBleName !== devName)) { idBox.value = devName; }
        lastBleName = devName;
      }
      var base = ble ? "Connected (BLE)." : "Connected (fake node).";
      logLine("i", base); setStatus(base); fwText = "";
      if (!$("pin").value) {
        setStatus(base + " Nothing sent yet.");
        msg("scanMsg", "warn", "Connected. Nothing has been sent: enter the PIN and press Unlock (or Enter in the PIN box).");
      } else { var u = await unlockAndRead(); result.pin = u.pin; result.fw = u.fw; }
      result.ok = !!client;
    } catch (e) {
      giveUpLink(); setStatus("Not connected.");
      msg("fwMsg", "bad", "Connect failed: " + e.message);
      result.error = e.message;
    } finally { busy = false; updateButtons(); }
    return result;
  }
  // PIN first, then firmware, then the optional scan. Caller holds the busy flag.
  async function unlockAndRead() {
    applyOpts();
    var base = connStatus();
    var u = await client.unlock();
    if (u.ok === false) { setStatus(base + " PIN rejected."); msg("scanMsg", "bad", "The node rejected the PIN. Fix it and press Unlock."); return { pin: false, fw: null }; }
    if (u.ok === null) { logLine("i", u.note + " Continuing."); }
    msg("scanMsg", "", "");
    var fw = await readFirmware(client);
    if (fw.version) { fwText = " FW v" + fw.version + "."; fwVersion = fw.version; }
    setStatus(connStatus() + (fw.version ? "" : " FW unknown."));
    if (fw.ok === false) { msg("fwMsg", "warn", "Firmware v" + fw.version + " < v1.3.0: DATACONV / sendD0=2 unsupported. Pushing will likely fail."); }
    if ($("autoScan").checked) { await runScan(); }
    return { pin: u.ok, fw: fw };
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
    clearDiff();
  }
  // ATZ / AT+FDR restart the node (bench 2026-12-08): no OK, the Bluetooth link closes. Expect it: no timeout error and
  // no lost-link banner, then reconnect to the same node by itself (no Bluetooth list), with the PIN as usual.
  // After AT+FDR the sub-band is 0 and the node can't join our network, so it is set back to 2 with one more restart.
  // Caller holds the busy flag. Returns the reconnect result ({ ok, error, ... }).
  var restarting = false;
  async function restartNode(cmd) {
    restarting = true;
    try {
      var fdr = /FDR/i.test(cmd), r = await restartOnce(cmd);
      if (fdr && r.ok) {
        logLine("i", "Factory reset done. It also set the network sub-band to 0, so the node can't join our network: setting it back to " + LAB_SUBBAND + " (one more restart).");
        try { await client.command("AT+CHE=" + LAB_SUBBAND); } catch (e) { /* reported below by the read-back */ }
        r = await restartOnce("ATZ");
        if (r.ok) {
          logLine("i", "Factory reset finished. The node's settings are factory values now: send a setup (Push + verify, or Send in the guided steps).");
          msg("cfgMsg", "warn", "Factory reset finished: the node has factory settings (its keys are kept). Push + verify to put a setup back.");
        }
      }
      return r;
    } finally {
      restarting = false;
      // The reconnect failed: the lost-link banner (guided page) was held back during the restart, so show it now.
      if (!client && window.__sdi12.onDisconnect) { window.__sdi12.onDisconnect(); }
    }
  }
  async function restartOnce(cmd) {
    logLine("i", "The node restarts after " + cmd + " and its Bluetooth link drops for a moment. The app reconnects by itself.");
    try { await client.command(cmd, 3000); } catch (e) { /* expected: the node restarts without an OK */ }
    if (client) { client.forgetLate(); }   // no late answer is coming after a restart
    if (transport instanceof FakeNode) {   // the built-in fake node has no link to drop: just unlock again
      await sleep(300); await unlockAndRead(); logLine("i", "Node restarted."); return { ok: !!client };
    }
    for (var w = 0; w < 50 && client; w++) { await sleep(100); }   // the link closes at once on the bench
    if (client) { await unlockAndRead(); logLine("i", "Node restarted (the link stayed up)."); return { ok: true }; }
    await sleep(window.__testRetryMs || 5000);   // the node's bootloader runs first; tests shorten the waits
    var r = null;
    for (var i = 0; i < 15 && !(r && r.ok); i++) {
      if (i > 0) { await sleep(window.__testRetryMs || 3000); }
      r = await reconnectSame();
    }
    if (r && r.ok) { logLine("i", "Node restarted and reconnected."); return r; }
    logLine("!", "Couldn't reconnect after the restart. Press the node's button for 1–3 s, then Connect.");
    return r || { ok: false, error: "Not connected" };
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

  // ---- Quick mode ----
  function quick() { return $("quickMode").checked; }
  try { $("quickMode").checked = localStorage.getItem("sdi12.quick") === "1"; } catch (e) { /* ignore */ }
  function syncQuick() {
    $("top").classList.toggle("quick", quick());
    try { localStorage.setItem("sdi12.quick", quick() ? "1" : "0"); } catch (e) { /* ignore */ }
    $("btnPush").textContent = quick() ? "Push (no read-back)" : "Push + verify";
  }
  $("quickMode").addEventListener("change", function () { syncQuick(); logLine("i", "Quick mode " + (quick() ? "on: fewer checks." : "off: full checks.")); });
  syncQuick();

  // ---- Scan bus: results are shown first; nothing enters the table until "Add to table" ----
  function renderScanBox() {
    var tb = $("scanRows"); tb.textContent = "";
    var found = scanRes.filter(function (r) { return r.present; });
    $("scanBox").hidden = found.length === 0;
    var taken = {};
    found.forEach(function (r) { taken[r.address] = true; });
    profile.sensors.forEach(function (s) { taken[s.address] = true; });
    found.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, String(r.address)));
      tr.appendChild(el("td", { "class": "mono" }, (r.catalogModel ? CATALOG[r.catalogModel].label : "? " + r.id.model) + " " + r.id.serial));
      tr.appendChild(el("td", null, r.mode === "concurrent" ? (r.quick ? "C! (assumed)" : "C!") : (r.mode === "sequential" ? "M! only" : (r.quick ? "not tested" : "none"))));
      tr.appendChild(el("td", { "class": "num" }, r.ttt !== undefined ? String(r.ttt) : "-"));
      var n = r.values !== undefined ? String(r.values) : "-";
      if (r.declared !== undefined && r.declared !== r.values) { n += " (" + r.declared + ")"; }
      tr.appendChild(el("td", { "class": "num" }, n));
      // Re-address any found sensor, known model or not: no model/profile needed.
      var tdA = el("td", { "class": "scanAct" }), sel = el("select");
      for (var a = 1; a <= 9; a++) { if (!taken[a]) { sel.appendChild(el("option", { value: String(a) }, String(a))); } }
      if (r.address !== 0) { sel.appendChild(el("option", { value: "0" }, "0 (factory)")); }
      var sb = el("button", { "class": "scanSet" }, "Set");
      sb.addEventListener("click", function () { changeAddress(r.address, parseInt(sel.value, 10), r); });
      tdA.appendChild(sel); tdA.appendChild(sb);
      tr.appendChild(tdA);
      var tdL = el("td");
      if (!r.catalogModel) {
        var lb = el("button", { "class": "learnBtn" }, "Learn");
        lb.title = r.data ? "Name its fields from the reading" : "Take a reading, then name its fields";
        lb.addEventListener("click", function () { learnFromScan(r); });
        tdL.appendChild(lb);
      }
      tr.appendChild(tdL);
      if (r.address < 1 || r.address > maxAddress() || !r.catalogModel || !r.mode) { tr.style.opacity = r.catalogModel || !r.mode ? ".75" : "1"; }
      tb.appendChild(tr);
    });
    updateButtons();
  }
  // Learn needs one reading; quick-mode scans have none yet, so take it now.
  function learnFromScan(r) {
    if (r.data) { openLearn(r); return; }
    if (busy || !client) { msg("scanMsg", "bad", "Connect first: Learn needs one reading from the sensor."); return; }
    busy = true; updateButtons();
    var o = opts();
    (async function () {
      try {
        setStatus("Reading the sensor at " + r.address + "...");
        var det = await probeAddress(client, r.address, o.sensorTimeoutMs, o.idTimeoutMs, r.id);
        Object.keys(det).forEach(function (k) { r[k] = det[k]; }); r.quick = false;
        renderScanBox();
        if (det.mode && det.data) { openLearn(det); } else { msg("scanMsg", "bad", "Neither C! nor M! returned data, so it cannot be learned from a reading. Use " + $("newModel").textContent + " instead."); }
      } catch (e) { msg("scanMsg", "bad", e.message); }
      finally { setStatus(connStatus()); busy = false; updateButtons(); }
    })();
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
    var sp = $("scanProg"), o = opts(), q = quick();
    try {
      applyOpts();
      var res = await detectSensors(client, list, o.sensorTimeoutMs, function (i, n, addr) {
        sp.hidden = false; sp.max = n; sp.value = i;
        if (addr !== null && addr !== undefined) { setStatus((q ? "Identifying " : "Probing ") + addr + " (" + (i + 1) + "/" + n + ")..."); }
      }, o.idTimeoutMs, q);
      setStatus(connStatus());
      var found = res.filter(function (r) { return r.present; });
      var usable = sensorsFromDetection(res);
      res.forEach(function (r) { if (r.present || (!r.noAnswer && !r.garbled)) { busKnown[r.address] = r.present; } else { delete busKnown[r.address]; } });   // unclear answers prove nothing
      scanRes = res; renderScanBox();
      var notes = [];
      var quiet = res.filter(function (r) { return !r.present && r.noAnswer; }).map(function (r) { return r.address; });
      var garbled = res.filter(function (r) { return !r.present && r.garbled; });
      if (quiet.length) { notes.push("no answer in time at " + quiet.join(",") + " (node busy or restarting? scan those again)"); }
      garbled.forEach(function (r) { notes.push(r.address + ": garbled reply '" + r.garbled + "', scan it again"); });
      found.forEach(function (r) {
        if (r.address < 1 || r.address > maxAddress()) { notes.push(r.address + ": " + r.id.serial + " is outside 1-" + maxAddress() + ", set its address"); }
        else if (!r.catalogModel) { notes.push(r.address + ": " + r.id.model + " not in catalog, press Learn"); }
        else if (!r.mode) { notes.push(r.address + (r.noAnswer ? ": the node stopped answering during the read test, scan it again" : ": no read mode worked, skipped")); }
      });
      msg("scanMsg", usable.length && !quiet.length && !garbled.length ? "ok" : "warn", found.length + " answered (" + found.map(function (r) { return r.address; }).join(",") + "); " + usable.length + " usable." +
        (q && found.length ? " Quick scan: C! support not tested (catalog defaults assumed)." : "") + (usable.length ? " Review, then Add to table." : "") + (notes.length ? " " + notes.join("; ") + "." : ""));
    } catch (e) { setStatus(connStatus()); msg("scanMsg", "bad", "Scan stopped: " + e.message); }
    finally { sp.hidden = true; }
  }
  $("btnScan").addEventListener("click", function () {
    if (busy || !client) { return; }
    busy = true; updateButtons();
    runScan().then(function () { busy = false; updateButtons(); });
  });

  // ---- Address new sensor: found at 0 -> next free address -> added to the table (or listed, if the model is unknown) ----
  function commissionNext() {
    if (busy || !client) { return; }
    var free = freeAddresses();
    if (free.length === 0) { msg("scanMsg", "bad", "All addresses 1-" + maxAddress() + " are in the table."); return; }
    var pick = $("nextAddr").value;
    var cands = pick === "auto" ? free : [parseInt(pick, 10)];
    busy = true; updateButtons(); applyOpts();
    var o = opts(), q = quick();
    (async function () {
      try {
        msg("scanMsg", "", "");
        setStatus("Looking for a sensor at address 0...");
        var a0 = await identifyAt(client, 0, o.idTimeoutMs);
        var id0 = a0.id || null;
        if (a0.noAnswer) { msg("scanMsg", "warn", "The node didn't answer in time (busy sending, or restarting?). Try again in a moment."); return; }
        if (a0.garbled) { msg("scanMsg", "warn", "Something answered at address 0, but the reply was garbled ('" + a0.garbled + "'). Try again."); return; }
        if (!id0) { msg("scanMsg", "warn", "Nothing answers at address 0. Wire a new sensor (factory address 0), or use Scan bus for sensors that already have an address."); return; }
        var res = null, to = null;
        for (var i = 0; i < cands.length; i++) {
          to = cands[i];
          setStatus("Setting address 0 -> " + to + " (" + id0.serial + ")...");
          res = await readdressSensor(client, 0, to, o.idTimeoutMs, o.sensorTimeoutMs,
            { before: id0, skipFreeCheck: busKnown[to] === false, checkOld: false, verify: !q });
          if (res.ok || !/already answers/.test(res.note) || pick !== "auto") { break; }
          busKnown[to] = true;
        }
        if (!res.ok) { msg("scanMsg", "bad", res.note); return; }
        busKnown[to] = true; busKnown[0] = false;
        var key = findCatalogModel(res.id.model), cat = CATALOG[key];
        var entry = null, text = id0.serial + " is now address " + to + (res.quick ? " (sensor confirmed; not re-identified)" : "") + ".";
        if (!cat) {
          // Unknown model: the address change is done; list it so it can be learned or re-addressed later.
          var row = { address: to, present: true, id: res.id, catalogModel: null, mode: null, quick: true };
          if (!q) {
            setStatus("Reading the unknown sensor at " + to + "...");
            var det = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs, res.id);
            row = det;
          }
          scanRes = scanRes.filter(function (r) { return r.address !== to && r.address !== 0; }).concat([row]).sort(function (a, b) { return a.address - b.address; });
          renderScanBox();
          text += " Model " + res.id.model + " is not in the catalog: it is listed above. Press Learn (or " + $("newModel").textContent + ") to use it, or wire the next sensor.";
        }
        else if (q || (cat.verified && !$("testRead").checked)) {
          entry = { address: to, model: key, mode: "concurrent", serial: res.id.serial, ttt: cat.ttt, values: cat.returns.length };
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

  // Re-address a sensor from the table, or any sensor found by a scan (scanRow), known model or not.
  function changeAddress(from, to, scanRow) {
    if (busy || !client) { return; }
    if (!window.confirm("Set address " + from + " -> " + to + "?\nOnly ONE sensor may be at " + from + ". All sensors answering there change together.")) { return; }
    busy = true; updateButtons(); applyOpts();
    var o = opts(), q = quick();
    (async function () {
      try {
        msg("scanMsg", "", "");
        setStatus("Setting address " + from + " -> " + to + "...");
        var before = scanRow && scanRow.id ? scanRow.id : null;
        var res = await readdressSensor(client, from, to, o.idTimeoutMs, o.sensorTimeoutMs,
          q ? { before: before || undefined, skipFreeCheck: busKnown[to] === false, checkOld: false, verify: false } : { before: before || undefined });
        if (!res.ok) { msg("scanMsg", "bad", res.note); return; }
        busKnown[from] = res.stillAtOld; busKnown[to] = true;
        var inTable = profile.sensors.filter(function (s) { return s.address === from; })[0];
        if (scanRow) { scanRow.address = to; scanRow.id = res.id; renderScanBox(); }
        if (inTable) {
          profile.sensors = profile.sensors.filter(function (s) { return s !== inTable; });
          if (to >= 1 && to <= maxAddress()) {
            if (q) { inTable.address = to; putSensor(inTable); }
            else {
              var fresh = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs, res.id);
              var entries = sensorsFromDetection([fresh]);
              if (entries.length) { putSensor(entries[0]); } else { inTable.address = to; putSensor(inTable); }
            }
          } else { renderSensors(); refresh(); }
        } else { renderSensors(); }
        var left = inTable && !(to >= 1 && to <= maxAddress());
        msg("scanMsg", res.stillAtOld ? "warn" : "ok", res.serial + " now at " + to + (to === 0 ? " (factory default)" : "") + (left ? "; removed from the table" : "") +
          (res.quick ? " (sensor confirmed; not re-identified)" : "") + "." + (res.note ? " " + res.note : ""));
      } catch (e) { msg("scanMsg", "bad", "Address change stopped: " + e.message + (/Not connected/.test(e.message) ? " The sensor may already have its new address: reconnect and Scan bus." : "")); }
      finally { setStatus(connStatus()); busy = false; updateButtons(); }
    })();
  }

  // ---- Read / push / verify ----
  var lastRows = [];
  // A Read + diff result belongs to one connection: cleared on connect and disconnect (and a dropped link), so an
  // old "Node matches the config" never shows for a node that is no longer there (found 2026-12-07).
  function clearDiff() { lastRows = []; $("diffWrap").hidden = true; $("diffRows").textContent = ""; msg("cfgMsg", "", ""); }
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
  // Bench 2026-12-08: a node that isn't on the network reads DR=0 whatever was sent. Say why, in the result message.
  async function netNote(rows) {
    if (!rows.some(function (r) { return r.label === "DR" && r.status !== "ok"; })) { return ""; }
    var n = await readNetwork(client);
    if (n.subband !== null && n.subband !== LAB_SUBBAND) { return " DR reads 0 because the node isn't on the network: its sub-band is " + n.subband + " (ours is " + LAB_SUBBAND + "). Use Command: Set sub-band " + LAB_SUBBAND + " + restart, then Push + verify."; }
    if (n.joined === false) { return " DR reads 0 because the node hasn't joined the network yet (AT+NJS=0). Wait a minute, then Verify."; }
    return "";
  }

  $("btnRead").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff(), s = summarize(rows);
      var nn = await netNote(rows);
      msg("cfgMsg", s.ok === rows.length ? "ok" : "warn", s.ok === rows.length ? "Node matches the config." : "Node differs: " + (rows.length - s.ok) + " of " + rows.length + " settings" + (s.stale ? ", " + s.stale + " leftover (a push clears them)" : "") + "." + nn);
    });
  });
  $("btnVerify").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff(), bad = rows.filter(function (r) { return r.status !== "ok"; });
      var nn = await netNote(rows);
      msg("cfgMsg", bad.length ? "bad" : "ok", bad.length ? bad.length + " of " + rows.length + " settings do not match." + nn : "Verified: all " + rows.length + " settings match.");
    });
  });
  $("btnPush").addEventListener("click", function () {
    if (!window.confirm("Erase command slots 1-F and write the generated config?")) { return; }
    withBusy(async function () {
      var warnings = await pushCommands(client, gen.commands, function (done, total) { progress(done, total); });
      var id = gen.configId;
      if (quick()) {
        msg("cfgMsg", "ok", "Pushed " + gen.commands.length + " commands (config " + id + "). Quick mode: not read back; press Verify to check." + (warnings.length ? " Node notes: " + warnings.join(" | ") : ""));
        return;
      }
      var rows = await readAndDiff(), bad = rows.filter(function (r) { return r.status !== "ok"; });
      var note = (warnings.length ? " Node notes: " + warnings.join(" | ") : "") + await netNote(rows);
      msg("cfgMsg", bad.length ? "bad" : "ok", bad.length ? "Pushed " + gen.commands.length + " commands (config " + id + "); " + bad.length + " settings do not read back." + note : "Pushed " + gen.commands.length + " commands (config " + id + "). Read back: all " + rows.length + " match." + note);
    });
  });

  // ---- Console ----
  var hist = [], hpos = 0;
  function sendConsole() {
    var cmd = $("consoleInput").value.trim();
    if (!cmd || busy || !client) { return; }
    if (!looksLikePin(cmd) && cmd !== $("pin").value) { hist.push(cmd); } hpos = hist.length; $("consoleInput").value = "";
    var t = parseFloat($("consoleTimeout").value), o = opts();
    var ms = t > 0 ? t * 1000 : (/!/.test(cmd) ? o.sensorTimeoutMs : o.timeoutMs);
    busy = true; updateButtons(); applyOpts();
    if (isRestartCommand(cmd)) {
      restartNode(cmd).catch(function (e) { logLine("!", e.message); }).then(function () { busy = false; updateButtons(); });
      return;
    }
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
  // ---- Common commands: click = send, shift+click = put in the box. {a} = the address picked next to them. ----
  var COMMON = [
    ["Version", "AT+VER=?"], ["Who's on the bus", "AT+CFGDEV=?!,0"], ["Identify {a}", "AT+CFGDEV={a}I!,0"],
    ["Read {a} (C!)", "AT+CFGDEV={a}C!,3,1"], ["Read {a} (M!)", "AT+CFGDEV={a}M!,3,1"],
    ["Last records", "AT+PLDTA=10,0"], ["Interval", "AT+TDC=?"], ["ADR / DR", ["AT+ADR=?", "AT+DR=?"]],
    ["Data mode", ["AT+ALLDATAMOD=?", "AT+DATAUP=?"]], ["12 V warm-up", "AT+12VT=?"],
    ["Slot 1", ["AT+COMMAND1=?", "AT+DATACONV1=?"]],
    ["Clear slots 1-F", "AT+CMDEAR=1,15", "Erase command slots 1-F on the node?"],
    ["Network: joined? sub-band", ["AT+NJS=?", "AT+CHE=?"]],
    ["Set sub-band " + LAB_SUBBAND + " + restart", ["AT+CHE=" + LAB_SUBBAND, "ATZ"], "Set the node's network sub-band to " + LAB_SUBBAND + " and restart it? Bluetooth drops for a moment; the app reconnects by itself."],
    ["Reset node", "ATZ", "Reset (reboot) the node? Bluetooth drops for a moment; the app reconnects by itself."],
    ["Factory reset (keeps keys)", "AT+FDR", "Reset all of the node's settings to factory defaults? The LoRaWAN keys are kept. The node restarts twice (the app sets the network sub-band back to " + LAB_SUBBAND + "); send a setup afterwards."]
  ];
  function fillA(cmd) { return cmd.replace(/\{a\}/g, $("cmdAddr").value); }
  async function sendMany(cmds) {
    if (busy || !client) { return; }
    busy = true; updateButtons(); applyOpts();
    var o = opts();
    try {
      for (var i = 0; i < cmds.length; i++) {
        var ms = /!/.test(cmds[i]) ? o.sensorTimeoutMs : o.timeoutMs;
        hist.push(cmds[i]); hpos = hist.length;
        if (isRestartCommand(cmds[i])) { var rr = await restartNode(cmds[i]); if (!rr.ok) { break; } continue; }
        try { var r = await client.command(cmds[i], ms); if (!r.ok) { logLine("i", "Node reported an error."); } }
        catch (e) { logLine("!", e.message + " (no OK within " + Math.round(ms / 1000) + " s)"); if (/Not connected/.test(e.message)) { break; } }
      }
    } finally { busy = false; updateButtons(); }
  }
  function cmdButton(label, cmd, confirmText, box, onRemove) {
    var b = el("button", { title: (Array.isArray(cmd) ? cmd : [cmd]).join("  then  ") + (onRemove ? "  (right-click to remove)" : "") }, fillA(label));
    if (/\{a\}/.test(label)) { b.setAttribute("data-label", label); }
    if (confirmText) { b.className = "danger"; }
    b.addEventListener("click", function (e) {
      var cmds = (Array.isArray(cmd) ? cmd : [cmd]).map(fillA);
      if (e.shiftKey) { $("consoleInput").value = cmds[0]; $("consoleInput").focus(); return; }
      if (!client) { logLine("!", "Not connected."); return; }
      if (confirmText && !window.confirm(confirmText)) { return; }
      sendMany(cmds);
    });
    if (onRemove) { b.addEventListener("contextmenu", function (e) { e.preventDefault(); onRemove(); }); }
    box.appendChild(b);
  }
  COMMON.forEach(function (c) { cmdButton(c[0], c[1], c[2], $("cmdBtns")); });
  $("cmdAddr").addEventListener("change", function () {
    document.querySelectorAll("#cmdBtns button[data-label]").forEach(function (b) { b.textContent = fillA(b.getAttribute("data-label")); });
  });
  var CUSTOM_KEY = "sdi12.customCmds";
  function customRead() { try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]"); } catch (e) { return []; } }
  function renderCustom() {
    var box = $("cmdCustom"); box.textContent = "";
    customRead().forEach(function (c, i) {
      cmdButton(c, c, null, box, function () {
        if (!window.confirm("Remove the button " + c + "?")) { return; }
        var l = customRead(); l.splice(i, 1);
        try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(l)); } catch (e) { /* ignore */ }
        renderCustom();
      });
    });
  }
  $("cmdSaveCustom").addEventListener("click", function () {
    var c = $("consoleInput").value.trim();
    if (!c) { logLine("!", "Type a command in the box first, then save it as a button."); return; }
    if (looksLikePin(c) || c === $("pin").value) { logLine("!", "That looks like a PIN, so it is not saved."); return; }
    var l = customRead(); if (l.indexOf(c) < 0) { l.push(c); }
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(l)); } catch (e) { /* ignore */ }
    renderCustom(); logLine("i", "Saved command button: " + c + " (right-click it to remove).");
  });
  renderCustom();

  $("clearLog").addEventListener("click", function () { $("log").textContent = ""; });
  $("copyLog").addEventListener("click", function () { copyText($("log").textContent, $("copyLog")); });

  // ---- Start ----
  renderModels(); renderSensors(); refresh(); updateButtons();
  // Bridge for the guided page (same page, Advanced tab): one connection, one sensor list, one console.
  window.__sdi12 = {
    get profile() { return profile; }, get transport() { return transport; }, get gen() { return gen; },
    get client() { return client; }, get busy() { return busy; }, get fwVersion() { return fwVersion; },
    onLog: null, onDisconnect: null,
    log: logLine, opts: opts, connect: connect, disconnect: disconnect, reconnect: reconnectSame,
    get canReconnect() { return !!lastBle; }, get restarting() { return restarting; }, restartNode: restartNode,
    setBusy: function (b) { busy = !!b; updateButtons(); },
    setProfile: function (p) { profile = p; $("tdcMin").value = p.tdcMinutes; $("warmup").value = p.warmupMs; renderSensors(); refresh(); return gen; },
    refresh: function () { renderSensors(); refresh(); return gen; },
    applyConfig: function (c, label) { applyConfig(c, label); return gen; },
    dropPractice: dropPractice, saveModels: function (keys) { libSave(keys); renderModels(); }
  };
})();
