(function () {
  "use strict";
  useExampleModels();   // older reference page: keeps the Solyx 14 example as a built-in type
  var $ = function (id) { return document.getElementById(id); };
  FORMATTER_TEMPLATE = $("formatterTpl").textContent;

  // ---- Web Bluetooth transport (Dragino BLE UART: service FFE0, characteristic FFE1) ----
  var BLE_SERVICE = "0000ffe0-0000-1000-8000-00805f9b34fb";
  var BLE_CHAR = "0000ffe1-0000-1000-8000-00805f9b34fb";

  function BleTransport(getOpts) {
    this.getOpts = getOpts;
    this.onLine = null;
    this.onDisconnect = null;
    this.buf = "";
    this.idle = null;
    this.dec = new TextDecoder();
    this.enc = new TextEncoder();
  }
  BleTransport.prototype.connect = async function () {
    var self = this;
    var prefix = (this.getOpts().namePrefix || "").trim();
    var req = prefix ? { filters: [{ namePrefix: prefix }], optionalServices: [BLE_SERVICE] } : { acceptAllDevices: true, optionalServices: [BLE_SERVICE] };
    this.device = await navigator.bluetooth.requestDevice(req);
    logLine("i", "Bluetooth device chosen: " + (this.device.name || "(no name)"));
    // Chrome hands back the same device object when the same node is chosen again: drop the previous session's listener.
    if (BleTransport.current && BleTransport.current !== this) { BleTransport.current._detach(); }
    BleTransport.current = this;
    this._onGatt = function () { logLine("i", "Bluetooth connection closed."); if (self.onDisconnect) { self.onDisconnect(); } };
    this.device.addEventListener("gattserverdisconnected", this._onGatt);
    var server = await this.device.gatt.connect();
    var svc = await server.getPrimaryService(BLE_SERVICE);
    this.ch = await svc.getCharacteristic(BLE_CHAR);
    await this.ch.startNotifications();
    this.ch.addEventListener("characteristicvaluechanged", function (e) { self._feed(self.dec.decode(e.target.value)); });
  };
  BleTransport.prototype._detach = function () {
    if (this.device && this._onGatt) { this.device.removeEventListener("gattserverdisconnected", this._onGatt); }
    this._onGatt = null;
  };
  BleTransport.prototype.disconnect = async function () {
    if (this.device && this.device.gatt.connected) { this.device.gatt.disconnect(); }
  };
  BleTransport.prototype.write = async function (text) {
    if (!this.device || !this.device.gatt.connected) { throw new Error("Not connected: Bluetooth is disconnected."); }
    var o = this.getOpts();
    var data = this.enc.encode(text);
    for (var i = 0; i < data.length; i += o.chunk) {
      var part = data.slice(i, i + o.chunk);
      var p = this.ch.properties;
      if (p.write && this.ch.writeValueWithResponse) { await this.ch.writeValueWithResponse(part); }
      else if (p.writeWithoutResponse) { await this.ch.writeValueWithoutResponse(part); }
      else { await this.ch.writeValue(part); }
      if (o.chunkDelay > 0) { await sleep(o.chunkDelay); }
    }
  };
  // Lines end at CR/LF; a prompt with no line ending is flushed after a short idle.
  BleTransport.prototype._feed = function (s) {
    var self = this;
    this.buf += s;
    // A CR at the very end may be the first half of a CR LF split across two packets: wait for the next packet.
    var hold = "";
    if (this.buf.charAt(this.buf.length - 1) === "\r") { hold = "\r"; this.buf = this.buf.slice(0, -1); }
    var parts = this.buf.split(/\r\n|\r|\n/);
    this.buf = parts.pop() + hold;
    parts.forEach(function (l) { if (self.onLine) { self.onLine(l); } });   // every line, untrimmed, blank ones too
    clearTimeout(this.idle);
    if (this.buf.length > 0) {
      this.idle = setTimeout(function () {
        var l = self.buf.replace(/\r$/, "");
        self.buf = "";
        if (self.onLine) { self.onLine(l); }
      }, 150);
    }
  };

  // ---- State ---------------------------------------------------------------------------
  var profile = {
    tdcMinutes: 20, warmupMs: 5000,
    sensors: [
      { address: 1, model: "solyx14", mode: "concurrent" },
      { address: 2, model: "solyx14", mode: "concurrent" },
      { address: 3, model: "solyx14", mode: "concurrent" }
    ]
  };
  var gen = null, client = null, transport = null, busy = false;

  function logLine(dir, text) {
    var t = new Date().toTimeString().slice(0, 8);
    var log = $("log");
    log.textContent += t + " " + dir + " " + text + "\n";
    log.scrollTop = log.scrollHeight;
  }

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
    var a = el("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain" }));
    a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }

  // ---- Sensors table -----------------------------------------------------------------------
  function renderSensors() {
    var tbody = $("sensorRows");
    tbody.textContent = "";
    profile.sensors.forEach(function (s, idx) {
      var tr = el("tr");
      var tdA = el("td");
      var selA = el("select");
      for (var a = 1; a <= maxAddress(); a++) { var o = el("option", { value: a }, String(a)); if (a === s.address) { o.selected = true; } selA.appendChild(o); }
      selA.addEventListener("change", function () {
        s.address = parseInt(selA.value, 10);
        delete s.serial; delete s.ttt; delete s.values;   // what we detected belonged to the old address
        renderSensors(); refresh();
      });
      tdA.appendChild(selA);

      var tdM = el("td");
      var selM = el("select");
      Object.keys(CATALOG).forEach(function (k) {
        var o = el("option", { value: k }, CATALOG[k].label + (CATALOG[k].verified ? "" : " (unverified)"));
        if (k === s.model) { o.selected = true; }
        selM.appendChild(o);
      });
      selM.addEventListener("change", function () { s.model = selM.value; refresh(); });
      tdM.appendChild(selM);

      var tdR = el("td");
      var selR = el("select");
      [["concurrent", "Concurrent (aC!)"], ["sequential", "Sequential (aM!)"]].forEach(function (p) {
        var o = el("option", { value: p[0] }, p[1]); if (p[0] === s.mode) { o.selected = true; } selR.appendChild(o);
      });
      selR.addEventListener("change", function () { s.mode = selR.value; refresh(); });
      tdR.appendChild(selR);

      var detected = "-";
      if (s.serial) {
        detected = "serial " + s.serial + (s.ttt !== undefined ? ", ready in " + s.ttt + " s" : "") + (s.values !== undefined ? ", " + s.values + " numbers" : "");
      }
      var tdD = el("td", { "class": "hint" }, detected);

      var tdX = el("td");
      var rm = el("button", null, "Remove");
      rm.addEventListener("click", function () { profile.sensors.splice(idx, 1); renderSensors(); refresh(); });
      tdX.appendChild(rm);

      tr.appendChild(tdA); tr.appendChild(tdM); tr.appendChild(tdR); tr.appendChild(tdD); tr.appendChild(tdX);
      tbody.appendChild(tr);
    });
    $("addSensor").disabled = profile.sensors.length >= maxAddress();
  }

  $("addSensor").addEventListener("click", function () {
    var used = {};
    profile.sensors.forEach(function (s) { used[s.address] = true; });
    for (var a = 1; a <= maxAddress(); a++) {
      if (!used[a]) { profile.sensors.push({ address: a, model: "solyx14", mode: "concurrent" }); break; }
    }
    renderSensors(); refresh();
  });

  $("saveProfile").addEventListener("click", function () {
    download("sdi12-node-profile.json", JSON.stringify({ version: 1, tdcMinutes: profile.tdcMinutes, warmupMs: profile.warmupMs, sensors: profile.sensors }, null, 2), "application/json");
  });
  $("loadProfileBtn").addEventListener("click", function () { $("loadProfile").click(); });
  $("loadProfile").addEventListener("change", function () {
    var f = $("loadProfile").files[0];
    if (!f) { return; }
    var r = new FileReader();
    r.onload = function () {
      try {
        var p = JSON.parse(r.result);
        if (!Array.isArray(p.sensors)) { throw new Error("no sensor list"); }
        profile.tdcMinutes = p.tdcMinutes > 0 ? p.tdcMinutes : 20;
        profile.warmupMs = p.warmupMs >= 0 ? p.warmupMs : 5000;
        profile.sensors = p.sensors.map(function (s) {
          var o = { address: parseInt(s.address, 10), model: s.model, mode: s.mode };
          if (s.serial) { o.serial = String(s.serial); }
          if (typeof s.ttt === "number") { o.ttt = s.ttt; }
          if (typeof s.values === "number") { o.values = s.values; }
          return o;
        });
        $("tdcMin").value = profile.tdcMinutes; $("warmup").value = profile.warmupMs;
        renderSensors(); refresh();
      } catch (e) { banner("bad", "Could not load that profile: " + e.message); }
    };
    r.readAsText(f);
    $("loadProfile").value = "";
  });

  $("tdcMin").addEventListener("input", function () { profile.tdcMinutes = parseFloat($("tdcMin").value); refresh(); });
  $("warmup").addEventListener("input", function () { profile.warmupMs = parseInt($("warmup").value, 10); refresh(); });

  // ---- Generated output ------------------------------------------------------------------------
  function refresh() {
    gen = generateConfig(profile);
    var errBox = $("genErrors");
    errBox.textContent = "";
    if (gen.errors.length > 0) {
      var b = el("div", { "class": "banner bad" });
      var ul = el("ul", { "class": "plain" });
      gen.errors.forEach(function (e) { ul.appendChild(el("li", null, e)); });
      b.appendChild(ul); errBox.appendChild(b);
      $("genBody").hidden = true;
      updateButtons();
      return;
    }
    $("genBody").hidden = false;

    var chips = $("chips"); chips.textContent = "";
    chips.appendChild(el("span", { "class": "chip ok" }, "Payload " + gen.budget.bytes + " of " + gen.budget.limit + " bytes (one uplink)"));
    chips.appendChild(el("span", { "class": "chip ok" }, "Slots " + gen.budget.slotsUsed + " of " + gen.budget.slotLimit));

    var wbox = $("genWarnings"); wbox.textContent = "";
    gen.warnings.forEach(function (w) { wbox.appendChild(el("div", { "class": "banner warn" }, w)); });

    var rows = $("slotRows"); rows.textContent = "";
    gen.slots.forEach(function (sl, i) {
      var tr = el("tr");
      tr.appendChild(el("td", null, slotName(i + 1)));
      tr.appendChild(el("td", { "class": "mono" }, sl.command));
      tr.appendChild(el("td", null, { start: "start (concurrent)", read: "read results", measure: "measure + read" }[sl.role] + " (address " + sl.address + ")"));
      tr.appendChild(el("td", { "class": "mono" }, sl.dataconv || "-"));
      rows.appendChild(tr);
    });
    $("cmdList").textContent = gen.commands.join("\n");
    $("sampleHex").textContent = gen.sampleUplink;
    $("formatterText").value = gen.formatter;
    updateButtons();
  }

  $("copyCmds").addEventListener("click", function () { copyText(gen.commands.join("\n"), $("copyCmds")); });
  $("copyFormatter").addEventListener("click", function () { copyText(gen.formatter, $("copyFormatter")); });
  $("downloadFormatter").addEventListener("click", function () { download("sdi12-ttn-formatter.js", gen.formatter, "text/javascript"); });

  // ---- Connection and actions --------------------------------------------------------------------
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
  try { var savedPrefix = localStorage.getItem("sdi12.namePrefix"); if (savedPrefix !== null) { $("namePrefix").value = savedPrefix; } } catch (e) { /* storage unavailable */ }
  $("namePrefix").addEventListener("input", function () { try { localStorage.setItem("sdi12.namePrefix", $("namePrefix").value); } catch (e) { /* ignore */ } });
  function applyOpts() { if (client) { client.setOptions(opts()); } }
  ["timeoutMs", "eol", "pin", "pinFormat"].forEach(function (id) { $(id).addEventListener("input", applyOpts); $(id).addEventListener("change", applyOpts); });

  function banner(kind, text) {
    if (text) { logLine("i", text); }
    var b = $("banner");
    b.textContent = "";
    if (text) { b.appendChild(el("div", { "class": "banner " + kind }, text)); }
  }
  function setStatus(t) { $("status").textContent = t; }

  function updateButtons() {
    var connected = !!client;
    var ok = gen && gen.errors.length === 0;
    $("connect").disabled = connected || busy;
    $("disconnect").disabled = !connected || busy;
    $("unlock").disabled = !connected || busy;
    $("btnRead").disabled = !connected || busy || !ok;
    $("btnPush").disabled = !connected || busy || !ok;
    $("btnVerify").disabled = !connected || busy || !ok;
    $("btnDetect").disabled = !connected || busy;
    $("scanWhy").textContent = !connected ? "Not connected. Press Connect (the node drops Bluetooth after 60 s with no activity; press its button for 1-3 s first)." : (busy ? "Busy: wait for the current operation to finish." : "");
    $("consoleInput").disabled = !connected || busy;
    $("consoleSend").disabled = !connected || busy;
  }

  function progress(done, total) {
    var p = $("prog"); p.hidden = false; p.max = total; p.value = done;
  }

  async function connect() {
    banner("", ""); fwBanner("", ""); scanBanner("", "");
    var useBle = $("connBle").checked;
    try {
      busy = true; updateButtons();
      if (useBle) {
        if (!navigator.bluetooth) { throw new Error("Web Bluetooth is not available in this browser. Use Chrome or Edge."); }
        transport = new BleTransport(opts);
        transport.onDisconnect = function () { if (client) { client.markClosed(); } client = null; transport = null; setStatus("Disconnected."); updateButtons(); };
      } else {
        transport = new FakeNode({ requirePin: $("fakePin").checked, newSensorAt0: $("fakeNew").checked });
      }
      client = new AtClient(transport, Object.assign(opts(), { log: logLine }));
      await transport.connect();
      var base = useBle ? "Connected over Bluetooth." : "Connected to the fake node (demo).";
      logLine("i", base);
      setStatus(base);
      fwText = "";
      if (!$("pin").value) {
        setStatus(base + " Nothing sent yet.");
        scanBanner("warn", "Connected. Nothing has been sent: enter the PIN and press Unlock (or Enter in the PIN box).");
      } else { await unlockAndRead(); }
    } catch (e) {
      client = null; transport = null;
      setStatus("Not connected.");
      banner("bad", "Could not connect: " + e.message);
    } finally { busy = false; updateButtons(); }
  }

  // PIN first, then firmware, then the optional scan. Caller holds the busy flag.
  async function unlockAndRead() {
    applyOpts();
    var u = await client.unlock();
    if (u.ok === false) { setStatus(connectedStatus() + " PIN rejected."); scanBanner("bad", "The node rejected the PIN. Fix it and press Unlock."); return; }
    if (u.ok === null) { logLine("i", u.note + " Continuing."); }
    scanBanner("", "");
    var fw = await readFirmware(client);
    if (fw.version) { fwText = " Firmware v" + fw.version + "."; }
    setStatus(connectedStatus() + (fw.version ? "" : " Firmware version could not be read."));
    if (fw.ok === false) { fwBanner("warn", "Firmware v" + fw.version + " is older than v1.3.0. The commands this tool writes (DATACONV and the send-D0=2 option) need v1.3.0 or newer. You can still push, but expect problems."); }
    if ($("autoScan").checked) { await runScan(true); }
  }
  function unlockClicked() {
    if (busy || !client) { return; }
    busy = true; updateButtons();
    unlockAndRead().catch(function (e) { scanBanner("bad", e.message); }).then(function () { busy = false; updateButtons(); });
  }
  $("unlock").addEventListener("click", unlockClicked);
  $("pin").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); unlockClicked(); } });

  async function disconnect() {
    try { if (transport) { await transport.disconnect(); } } catch (e) { /* ignore */ }
    client = null; transport = null; logLine("i", "Disconnected."); setStatus("Disconnected."); updateButtons();
  }

  async function withBusy(fn) {
    if (busy || !client) { return; }
    busy = true; updateButtons(); banner("", "");
    applyOpts();
    try { await fn(); }
    catch (e) { banner("bad", e.message); logLine("!", e.message); }
    finally { busy = false; $("prog").hidden = true; updateButtons(); }
  }

  var lastRows = [];
  function renderDiff(rows) {
    lastRows = rows;
    $("diffWrap").hidden = false;
    var s = summarize(rows);
    $("diffCounts").textContent = s.ok + " match, " + s.change + " differ, " + s.new + " to write, " + s.stale + " leftover";
    var tb = $("diffRows"); tb.textContent = "";
    var showAll = $("showAll").checked;
    var labels = { ok: "match", change: "differs", "new": "to write", stale: "leftover" };
    rows.forEach(function (r) {
      if (r.status === "ok" && !showAll) { return; }
      var tr = el("tr");
      tr.appendChild(el("td", { "class": "mono" }, r.label));
      tr.appendChild(el("td", { "class": "mono" }, r.current === "" ? "(empty)" : r.current));
      tr.appendChild(el("td", { "class": "mono" }, r.desired));
      var td = el("td"); td.appendChild(el("span", { "class": "badge " + r.status }, labels[r.status])); tr.appendChild(td);
      tb.appendChild(tr);
    });
    if (tb.children.length === 0) {
      var tr2 = el("tr"); var td2 = el("td", { colspan: 4 }, "Everything matches the generated configuration."); tr2.appendChild(td2); tb.appendChild(tr2);
    }
  }
  $("showAll").addEventListener("change", function () { renderDiff(lastRows); });

  async function readAndDiff() {
    var state = await readNodeState(client, progress);
    var rows = diffState(state, gen.expected);
    renderDiff(rows);
    return rows;
  }

  $("connect").addEventListener("click", connect);
  $("disconnect").addEventListener("click", disconnect);

  $("btnRead").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff();
      var s = summarize(rows);
      if (s.ok === rows.length) { banner("ok", "The node already matches the generated configuration."); }
      else { banner("warn", "Read " + rows.length + " settings. " + (s.stale > 0 ? s.stale + " leftover entries would be cleared by a push. " : "") + "Review the differences below."); }
    });
  });

  $("btnVerify").addEventListener("click", function () {
    withBusy(async function () {
      var rows = await readAndDiff();
      var bad = rows.filter(function (r) { return r.status !== "ok"; });
      if (bad.length === 0) { banner("ok", "Verified: all " + rows.length + " settings match the generated configuration."); }
      else { banner("bad", bad.length + " of " + rows.length + " settings do not match. See the table."); }
    });
  });

  $("btnPush").addEventListener("click", function () {
    if (!window.confirm("This erases command slots 1-15 on the node and writes the generated configuration. Continue?")) { return; }
    withBusy(async function () {
      var warnings = await pushCommands(client, gen.commands, function (done, total, cmd) { progress(done, total); });
      var rows = await readAndDiff();
      var bad = rows.filter(function (r) { return r.status !== "ok"; });
      var note = warnings.length ? " Node warnings: " + warnings.join(" | ") : "";
      if (bad.length === 0) { banner("ok", "Pushed " + gen.commands.length + " commands. Read back: all " + rows.length + " settings match." + note); }
      else { banner("bad", "Pushed, but " + bad.length + " settings do not read back as expected. See the table." + note); }
    });
  });

  var lastDetect = [];
  function renderDetect(results) {
    lastDetect = results;
    $("detectBox").hidden = false;
    var tb = $("detectRows"); tb.textContent = "";
    results.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", null, String(r.address)));
      var found, mode, details = [];
      if (!r.present) { found = "no response"; mode = "-"; }
      else {
        var idText = r.id.vendor + " " + r.id.model + ", serial " + r.id.serial + ", firmware " + r.id.firmware;
        found = r.catalogModel ? CATALOG[r.catalogModel].label + " (" + idText + ")" : "Not in the catalog: " + idText + " (skipped)";
        if (r.mode === "concurrent") { mode = "concurrent works"; }
        else if (r.mode === "sequential") { mode = "sequential (concurrent did not work: " + r.concurrent.note + ")"; }
        else { mode = "neither worked (concurrent: " + r.concurrent.note + "; sequential: " + (r.sequential ? r.sequential.note : "-") + ")"; }
        if (r.ttt !== undefined) { details.push("ready in " + r.ttt + " s"); }
        if (r.values !== undefined) {
          details.push(r.values + " numbers returned");
          if (r.declared !== undefined && r.declared !== r.values) { details.push("start reply said " + r.declared); }
          if (r.catalogModel && r.values !== CATALOG[r.catalogModel].returns.length) { details.push("catalog expects " + CATALOG[r.catalogModel].returns.length); }
        }
      }
      var outside = r.present && !(r.address >= 1 && r.address <= maxAddress());
      if (outside) { details.push("address " + r.address + " is outside 1-" + maxAddress() + ", so it cannot be used until it is changed"); }
      tr.appendChild(el("td", null, found));
      tr.appendChild(el("td", null, mode));
      tr.appendChild(el("td", { "class": "hint" }, details.join("; ") || "-"));
      var act = el("td");
      if (outside) {
        var taken = {}; results.forEach(function (x) { if (x.present) { taken[x.address] = true; } });
        var sel = el("select", { "class": "newAddr" });
        for (var na = 1; na <= maxAddress(); na++) { if (!taken[na]) { sel.appendChild(el("option", { value: String(na) }, String(na))); } }
        if (sel.children.length === 0) { act.appendChild(el("span", { "class": "hint" }, "No free address in 1-" + maxAddress() + ".")); }
        else {
          var btn = el("button", { "class": "chgAddr" }, "Change address");
          btn.addEventListener("click", function () { changeAddress(r.address, parseInt(sel.value, 10)); });
          act.appendChild(el("span", null, "to "));
          act.appendChild(sel); act.appendChild(btn);
        }
      }
      tr.appendChild(act);
      tb.appendChild(tr);
    });
    var usable = sensorsFromDetection(results);
    $("useDetected").disabled = usable.length === 0;
    $("detectNote").textContent = usable.length === 0 ? "Nothing usable found." : usable.length + " sensor" + (usable.length > 1 ? "s" : "") + " can be used.";
  }

  function fwBanner(kind, text) {
    if (text) { logLine("i", text); }
    var b = $("fwBanner"); b.textContent = "";
    if (text) { b.appendChild(el("div", { "class": "banner " + kind }, text)); }
  }
  function scanBanner(kind, text) {
    if (text) { logLine("i", text); }
    var b = $("scanBanner"); b.textContent = "";
    if (text) { b.appendChild(el("div", { "class": "banner " + kind }, text)); }
  }

  var fwText = "";
  function connectedStatus() { return (transport && transport instanceof FakeNode ? "Connected to the fake node (demo)." : "Connected over Bluetooth.") + fwText; }

  // Step 1: check the node's settings, then probe the sensor addresses. Caller holds the busy flag.
  async function runScan(auto) {
    var list = parseAddressList($("probeList").value);
    scanBanner("", "");
    $("nodeCheck").textContent = "";
    if (list.length === 0) { scanBanner("bad", "Enter addresses between 0 and 9, for example 0-9 or 1,3."); return; }
    var sp = $("scanProg");
    function scanProgress(done, total) { sp.hidden = false; sp.max = total; sp.value = done; }
    try {
      applyOpts();
      if (gen && gen.errors.length === 0) {
        setStatus("Reading the node's settings...");
        var rows = await readAndDiff();
        var s = summarize(rows);
        $("nodeCheck").textContent = s.ok === rows.length
          ? "Node settings: all " + rows.length + " match the configuration generated from the sensor table."
          : "Node settings: " + s.ok + " match, " + s.change + " differ, " + s.new + " not written yet, " + s.stale + " leftover (compared with the sensor table below).";
      } else { $("nodeCheck").textContent = "Node settings: not compared (fix the sensor table first)."; }
      var o = opts();
      var results = await detectSensors(client, list, o.sensorTimeoutMs, function (i, n, addr) {
        scanProgress(i, n);
        if (addr !== null && addr !== undefined) { setStatus("Probing address " + addr + " (" + (i + 1) + " of " + n + ")..."); }
      }, o.idTimeoutMs);
      setStatus(connectedStatus());
      renderDetect(results);
      var found = results.filter(function (r) { return r.present; }).length;
      var usable = sensorsFromDetection(results).length;
      scanBanner(usable > 0 ? "ok" : "warn", found + " of " + list.length + " addresses answered; " + usable + " can be used. Review the table, then choose Use these sensors. Your sensor table has not been changed.");
    } catch (e) {
      setStatus(connectedStatus());
      scanBanner("bad", (auto ? "Automatic scan stopped: " : "Scan stopped: ") + e.message);
      logLine("!", e.message);
    } finally { sp.hidden = true; }
  }

  function changeAddress(from, to) {
    if (busy || !client) { return; }
    if (!window.confirm("Change the sensor at address " + from + " to address " + to + "?\n\nOnly ONE sensor may be at address " + from + " right now. Every sensor answering there would change together and then share the new address.")) { return; }
    busy = true; updateButtons(); applyOpts();
    var o = opts();
    (async function () {
      try {
        scanBanner("", "");
        setStatus("Changing address " + from + " to " + to + "...");
        var res = await readdressSensor(client, from, to, o.idTimeoutMs, o.sensorTimeoutMs);
        if (!res.ok) { scanBanner("bad", res.note); return; }
        setStatus("Checking the sensor at address " + to + "...");
        var fresh = await probeAddress(client, to, o.sensorTimeoutMs, o.idTimeoutMs);
        var next = lastDetect.filter(function (x) { return x.address !== from && x.address !== to; });
        next.push(fresh);
        if (res.stillAtOld) { next.push(await probeAddress(client, from, o.sensorTimeoutMs, o.idTimeoutMs)); }
        next.sort(function (a, b) { return a.address - b.address; });
        renderDetect(next);
        scanBanner(res.stillAtOld ? "warn" : "ok", "Sensor " + res.serial + " is now at address " + to + "." + (res.note ? " " + res.note : " Connect the next new sensor and scan again."));
      } catch (e) { scanBanner("bad", "Address change stopped: " + e.message); logLine("!", e.message); }
      finally { setStatus(connectedStatus()); busy = false; updateButtons(); }
    })();
  }

  $("btnDetect").addEventListener("click", function () {
    if (busy || !client) { return; }
    busy = true; updateButtons();
    runScan(false).then(function () { busy = false; updateButtons(); });
  });

  $("useDetected").addEventListener("click", function () {
    var sensors = sensorsFromDetection(lastDetect);
    if (sensors.length === 0) { return; }
    profile.sensors = sensors;
    renderSensors(); refresh();
    scanBanner("ok", "Sensor table filled from detection (" + sensors.length + " sensors). The generated configuration below is updated.");
  });

  // ---- Console: send a raw line to the node ----
  var history = [], histPos = 0;
  function sendConsole() {
    var cmd = $("consoleInput").value.trim();
    if (!cmd || busy || !client) { return; }
    history.push(cmd); histPos = history.length;
    $("consoleInput").value = "";
    var t = parseFloat($("consoleTimeout").value);
    var o = opts();
    var ms = t > 0 ? t * 1000 : (/!/.test(cmd) ? o.sensorTimeoutMs : o.timeoutMs);
    busy = true; updateButtons(); applyOpts();
    client.command(cmd, ms).then(function (r) {
      if (!r.ok) { logLine("i", "The node reported an error for that command."); }
    }, function (e) {
      logLine("!", e.message + " (no OK within " + Math.round(ms / 1000) + " s; any lines received are shown above)");
    }).then(function () { busy = false; updateButtons(); if (client) { $("consoleInput").focus(); } });
  }
  $("consoleSend").addEventListener("click", sendConsole);
  $("consoleInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); sendConsole(); }
    else if (e.key === "ArrowUp" && history.length) { e.preventDefault(); histPos = Math.max(0, histPos - 1); this.value = history[histPos]; }
    else if (e.key === "ArrowDown" && history.length) { e.preventDefault(); histPos = Math.min(history.length, histPos + 1); this.value = histPos === history.length ? "" : history[histPos]; }
  });

  $("clearLog").addEventListener("click", function () { $("log").textContent = ""; });
  $("copyLog").addEventListener("click", function () { copyText($("log").textContent, $("copyLog")); });

  // ---- Init -----------------------------------------------------------------------------------------
  if (!navigator.bluetooth) {
    $("connBle").disabled = true;
    $("bleHint").textContent = "Bluetooth is unavailable in this browser (needs Chrome or Edge on desktop or Android, opened from https:// or a local file). The fake node still works.";
  } else {
    $("bleHint").textContent = "Press the node's button (1–3 s) first so Bluetooth is on; it switches off after 60 s without activity.";
    $("connBle").checked = true; $("connFake").checked = false;
  }
  function syncFakePin() { $("fakePinWrap").hidden = !$("connFake").checked; $("fakeNewWrap").hidden = !$("connFake").checked; $("prefixWrap").hidden = !$("connBle").checked; }
  $("connBle").addEventListener("change", syncFakePin);
  $("connFake").addEventListener("change", syncFakePin);
  syncFakePin();
  renderSensors();
  refresh();
})();
