// Guided setup: plain-language steps on top of core.js. It shares the Advanced tab's (v3) connection, sensor list,
// settings and console through window.__sdi12, so switching tabs never loses anything.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var B = window.__sdi12;
  var STEPS = ["start", "connect", "check", "sensors", "review", "send", "test", "paperwork"];
  var LABELS = { connect: "Connect", check: "Check node", sensors: "Add sensors", review: "Review", send: "Send", test: "Test reading", paperwork: "Paperwork" };
  var st = { visited: {}, resume: null, expectDrop: null, nodeSettings: null, step: "start", mode: "setup", practice: false, loaded: null, found: [], unknown: [], busKnown: {}, maxDone: 0,
             learnDraft: null, learnDet: null, sent: false, tested: false, prevModes: null, lastTraffic: Date.now(), gBusy: false, auto: false };

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) { Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); }
    if (text !== undefined) { e.textContent = text; }
    return e;
  }
  function announce(t) { $("gLive").textContent = ""; setTimeout(function () { $("gLive").textContent = t; }, 50); }
  function box(id, kind, parts) {
    var b = $(id); b.textContent = "";
    if (!parts) { return null; }
    var d = el("div", { "class": "g-msg " + kind });
    (Array.isArray(parts) ? parts : [parts]).forEach(function (p) { if (typeof p === "string") { d.appendChild(el("p", null, p)); } else { d.appendChild(p); } });
    b.appendChild(d);
    return d;
  }
  function o() { return B.opts(); }
  function cur() { return B.profile; }
  function maxA() { return maxAddress(); }

  // ---- Plain-language errors: what happened, likely reason, what to do; raw text behind Details ----
  function plain(e) {
    var m = String(e && e.message ? e.message : e);
    if (/Not connected|connection was closed|Bluetooth is disconnected|stopped acknowledging/i.test(m)) {
      return { what: "The node stopped responding over Bluetooth.", why: "The link drops when the node's button is pressed, when it restarts, or when you move out of range.",
               todo: "Press the node's button for 1–3 seconds, then press Reconnect. Your progress is kept.", raw: m, reconnect: true };
    }
    // Bench 2026-12-01: both of these mean the node's Bluetooth is off (no button press yet, or it timed out).
    if (/Connection attempt failed|GATT Server is disconnected|Cannot retrieve services|NetworkError/i.test(m)) {
      return { what: "The node's Bluetooth is off.", why: "It turns Bluetooth on for a short time after its button is pressed.",
               todo: "Press the node's button for 1–3 seconds, then connect again.", raw: m, reconnect: true };
    }
    if (/User cancelled|chooser|No device selected/i.test(m)) {
      return { what: "No node was chosen.", why: "The Bluetooth list was closed, or the node was not in it.", todo: "Press the node's button for 1–3 seconds, then press Connect again and pick the node.", raw: m };
    }
    if (/rejected the PIN|incorrect password/i.test(m)) {
      return { what: "The node didn't accept the PIN.", why: "The PIN doesn't match this node.", todo: "Check the 6 characters on the node's label and try again.", raw: m };
    }
    if (/Timed out/i.test(m)) {
      return { what: "The node didn't answer in time.", why: "It may be busy sending data, or Bluetooth is weak.", todo: "Move closer to the node and try again.", raw: m };
    }
    if (/bluetooth|Web Bluetooth|requestDevice/i.test(m)) {
      return { what: "Bluetooth isn't available.", why: "This browser or computer can't use Bluetooth right now.", todo: "Use Chrome or Edge, check that Bluetooth is switched on, and try again.", raw: m };
    }
    return { what: "Something went wrong.", why: "", todo: "Try again. If this keeps happening, try reloading the page or reconnecting in the Advanced tab.", raw: m };
  }
  // Link problems go to the banner under the tabs (visible on both tabs); everything else to the step's alert box.
  function showLink(p) {
    var b = $("gLink"); b.textContent = ""; b.hidden = false;
    var txt = el("div", { "class": "g-grow" });
    txt.appendChild(el("p", null, "")).appendChild(el("strong", null, p.what));
    txt.appendChild(el("p", null, (p.why ? p.why + " " : "") + p.todo));
    b.appendChild(txt);
    var rb = el("button", { "class": "g-btn", id: "gReconnect", type: "button" }, "Reconnect");
    rb.addEventListener("click", function () { reconnect(false); });
    b.appendChild(rb);
    if (!st.practice) {
      var ch = el("button", { "class": "g-btn sec", id: "gReconnectPick", type: "button" }, "Choose the node again");
      ch.title = "Use this if Reconnect doesn't work: the browser's Bluetooth list opens";
      ch.addEventListener("click", function () { reconnect(true); });
      b.appendChild(ch);
    }
    var det = el("details"); det.appendChild(el("summary", null, "Details")); det.appendChild(el("pre", null, p.raw)); b.appendChild(det);
    updatePill();
  }
  function hideLink() { $("gLink").hidden = true; $("gLink").textContent = ""; }
  function showError(e) {
    var p = plain(e);
    if (p.reconnect && st.step !== "connect" && st.step !== "start") { showLink(p); return p; }
    var parts = [el("strong", null, p.what)];
    if (p.why) { parts.push(p.why); }
    parts.push(p.todo);
    var d = box("gAlert", "bad", parts);
    d.setAttribute("role", "alert");
    var det = el("details"); det.appendChild(el("summary", null, "Details")); det.appendChild(el("pre", null, p.raw)); d.appendChild(det);
    updatePill();
    return p;
  }
  function clearError() { box("gAlert"); }

  // ---- Busy: one operation at a time, shared with the Advanced tab ----
  // resume: what to run again after a Reconnect if the link drops in the middle of this action (null = nothing).
  async function work(fn, resume) {
    if (st.gBusy) { return; }
    st.gBusy = true; syncButtons();
    try {
      clearError();
      // Something started in the Advanced tab (e.g. a scan) is still running: let it finish first. Two jobs at once
      // could change a sensor's number in the middle of a scan.
      if (B.busy) {
        box("gAlert", "warn", "Waiting for what you started in the Advanced tab to finish…");
        while (B.busy) { await sleep(150); }
        clearError();
      }
      B.setBusy(true); syncButtons();
      await fn();
    }
    catch (e) {
      var p = showError(e);
      if (p.reconnect && resume) { st.resume = resume; }
    }
    finally { st.gBusy = false; B.setBusy(false); syncButtons(); }
  }
  // Reconnect after a drop: first to the same node without the Bluetooth list; "Choose the node again" (or a
  // failed quick reconnect) opens the list. Then carry on with what the drop interrupted.
  function reconnect(pick) {
    return work(async function () {
      var r = null;
      if (!pick && !st.practice && B.canReconnect) {
        r = await B.reconnect();
        if (!r.ok && !r.error) { r.error = "Not connected"; }
        if (r.error) {
          showLink({ what: "Reconnecting without the Bluetooth list didn't work.", why: "", todo: "Press the node's button for 1–3 seconds, then press Choose the node again.", raw: r.error, reconnect: true });
          return;
        }
      } else {
        r = await connectNode();
      }
      if (r.pin === false) { throw new Error("The node rejected the PIN."); }
      hideLink(); updatePill(); st.lastTraffic = Date.now();
      box("gAlert", "ok", "Reconnected. Carrying on where you were.");
      announce("Reconnected.");
      var next = st.resume; st.resume = null;
      if (next) { setTimeout(next, 0); }
    });
  }
  function syncButtons() {
    var sec = document.querySelector("[data-step=" + st.step + "]");
    sec.querySelectorAll("button").forEach(function (b) { if (!b.hasAttribute("data-keep")) { b.disabled = st.gBusy; } });
    if (!st.gBusy) { stepButtons(); }
  }
  function stepButtons() {
    if (st.step === "connect") { $("gConnect").disabled = !$("gPin").value.trim() || (st.auto && !$("gAutoName").value.trim()); }
    if (st.step === "sensors") { $("gSensorsDone").disabled = cur().sensors.length === 0; $("gFind").disabled = !B.client || freeAddrs().length === 0; }
    if (st.step === "review") { $("gReviewNext").disabled = !B.gen || B.gen.errors.length > 0; }
    if (st.step === "test") { $("gTestNext").disabled = !st.tested; }
  }

  // ---- Set up from a file, automatically (decided 2026-12-07, option 1A) ----
  // The normal steps run one after another without Continue clicks. A person still connects (PIN, Bluetooth list) and
  // presses the node's button for the test reading. Any difference or problem stops the run on that step, which then
  // works as usual (st.auto off). Match rule (decided 2026-12-07): every sensor in the file has the same type at the
  // same number on the wire; different serial numbers are fine and the ones found are used for the paperwork.
  function autoBar(kind, text) {
    if (!kind) { box("gAutoBar"); return; }
    box("gAutoBar", kind, [el("strong", null, kind === "ok" ? "Automatic setup" : "Automatic setup paused"), text]);
  }
  function autoStop(why) { if (!st.auto) { return; } st.auto = false; autoBar("warn", why + " Carry on with the steps below."); }
  function autoNext(step, text) { if (!st.auto) { return; } autoBar("ok", text); setTimeout(function () { if (st.auto) { show(step); } }, 0); }

  // ---- Steps ----
  function renderSteps() {
    var ol = $("gSteps"); ol.textContent = "";
    ol.hidden = st.step === "start";
    STEPS.slice(1).forEach(function (s, i) {
      var li = el("li", null, (STEPS.indexOf(s) < STEPS.indexOf(st.step) ? "✓ " : (i + 1) + " ") + LABELS[s]);
      if (s === st.step) { li.setAttribute("aria-current", "step"); }
      else if (STEPS.indexOf(s) < STEPS.indexOf(st.step)) { li.className = "done"; }
      ol.appendChild(li);
    });
  }
  function show(step, opts2) {
    if (step !== "test") { st.expectDrop = null; }
    st.step = step;
    document.querySelectorAll("#guided [data-step]").forEach(function (s) { s.hidden = s.getAttribute("data-step") !== step; });
    renderSteps();
    if (!(opts2 && opts2.keepError)) { clearError(); }
    var h = document.querySelector("[data-step=" + step + "] h1");
    if (h) { h.focus(); announce(h.textContent); }
    window.scrollTo(0, 0);
    var light = opts2 && (opts2.light || (opts2.back && st.visited[step]));
    if (light) {
      // Back, or back from the Advanced tab: redraw from what is known without re-running the step (no rescan,
      // no re-read). Check node keeps its results and offers Check again.
      if (step === "sensors") { renderSensorList(); }
      if (step === "review") { reviewRefresh(false); }
      if (step === "check") { if (st.found) { renderCheckResult(); } else { ENTER.check(); } }   // a check that never finished runs again
      if (step === "connect" && ENTER.connect) { ENTER.connect(); }
    } else if (ENTER[step]) { ENTER[step](); }
    st.visited[step] = true;
    stepButtons();
  }
  // Back = the step before, showing what it had (no rescan). Check mode skips Add sensors (check -> review).
  var BACK = { connect: "start", check: "connect", sensors: "check", review: "sensors", send: "review", test: "send", paperwork: "test" };
  document.querySelectorAll("[data-back]").forEach(function (b) {
    b.addEventListener("click", function () {
      var to = BACK[st.step];
      if (to === "start") { st.auto = false; autoBar(); } else { autoStop("You went back."); }
      if (st.mode === "check" && st.step === "review" && !st.nameFirst) { to = "check"; }
      show(to, { back: true });
    });
  });

  // ---- Connection pill, console mirror, keep-alive ----
  function updatePill() {
    var t = B.client ? "Connected" + (B.transport instanceof FakeNode ? " (practice node)" : "") + (B.fwVersion ? " · firmware v" + B.fwVersion : "") : "Not connected";
    $("gConn").textContent = t;
  }
  $("gLog").textContent = $("log").textContent;
  B.onLog = function (t, dir, text) {
    if (dir === ">" || dir === "<") { st.lastTraffic = Date.now(); }   // only traffic with the node counts for the keep-alive
    // Practice or real follows the connection actually made, wherever it was made (bench 2026-12-02: after practising,
    // a real node connected in Advanced was still treated as the practice node, so the keep-alive never ran).
    if (dir === "i" && /^Connected \(/.test(text)) { st.practice = /fake node/.test(text); }
    if (dir === "i") { updatePill(); }
    var g = $("gLog"); g.appendChild(document.createTextNode(t + " " + dir + " " + text + "\n"));
    if ($("gConsole").open) { g.scrollTop = g.scrollHeight; }
  };
  $("clearLog").addEventListener("click", function () { $("gLog").textContent = ""; });
  // Advanced, wide screens: the connection status is shortened to fit one line, so its full text is also its tooltip.
  new MutationObserver(function () { $("status").title = $("status").textContent; }).observe($("status"), { childList: true, characterData: true, subtree: true });
  $("status").title = $("status").textContent;
  B.onDisconnect = function () {
    updatePill();
    if (st.expectDrop) { st.expectDrop(); return; }   // the Test step expects the drop a button press causes
    if (B.restarting) { return; }                     // ATZ / AT+FDR: the app expects the drop and reconnects by itself
    if (st.planned) { hideLink(); return; }           // the app closed the link itself (new node, another node): no banner
    showLink(plain(new Error("Not connected: the connection was closed.")));
  };
  // Close the link on purpose (Set up another node, Connect to a different node) without the "connection lost" banner.
  async function dropOnPurpose() {
    st.planned = true;
    try { await B.disconnect(); } finally { setTimeout(function () { st.planned = false; }, 1500); }
    hideLink();
  }
  // Keep-alive (decided): a harmless query while waiting, e.g. while a sensor is being wired. Bench 2026-12-01: the
  // node drops Bluetooth after about 45 s without traffic (45 s gaps were borderline), so send after 20 s of quiet.
  setInterval(function () {
    if (!B.client || B.busy || st.gBusy || B.transport instanceof FakeNode) { return; }
    if (Date.now() - st.lastTraffic < 20000) { return; }
    st.lastTraffic = Date.now();
    B.client.command("AT+VER=?", 5000).catch(function () { /* a drop is reported by onDisconnect */ });
  }, 2000);

  // ---- Tabs ----
  function tab(adv) {
    $("tabGuided").setAttribute("aria-selected", String(!adv)); $("tabAdvanced").setAttribute("aria-selected", String(adv));
    $("guided").hidden = adv; $("advanced").hidden = !adv;
    $("gConsole").hidden = adv;   // the Advanced tab has its own console panel; the bar would only cover its controls
    if (!adv) { show(st.step, { keepError: true, light: true }); }
    updatePill();
  }
  $("tabGuided").addEventListener("click", function () { tab(false); });
  $("tabAdvanced").addEventListener("click", function () { tab(true); });
  $("gStartAdvanced").addEventListener("click", function () { tab(true); });
  // Advanced Config panel, grouped (decided 2026-12-05, option B): small headings in the order you use it
  // (Settings, Node, Result, Files), labels lined up, the sample uplink folded away, and Sensor models moved to the
  // Sensors panel. Only existing v3 elements are moved (IDs and behaviour unchanged); the standalone v3 page keeps its layout.
  (function arrangeConfig() {
    var cfg = $("secCfg");
    var oldRows = [$("tdcMin").closest(".row"), $("nodeName").closest(".row")];   // noted before anything moves (moved elements leave the page until placed)
    function head(t) { return el("h3", { "class": "adv-sub" }, t); }
    function relabel(input, text) { var l = input.closest("label"); if (l && l.firstChild && l.firstChild.nodeType === 3) { l.firstChild.nodeValue = text + " "; } return l; }
    function form(labels) { var d = el("div", { "class": "adv-form" }); labels.forEach(function (l) { d.appendChild(l); }); return d; }
    var settings = form([relabel($("tdcMin"), "Interval (min)"), relabel($("warmup"), "Warm-up (ms)")]);
    settings.classList.add("adv-pair");
    var node = form([relabel($("nodeName"), "Node name"), relabel($("nodeId"), "DevEUI"), relabel($("site"), "Site")]);
    var sample = el("details", { "class": "adv-sample" }); sample.appendChild(el("summary", null, "Sample uplink"));
    var hex = $("sampleHex"); hex.parentNode.querySelectorAll("span.muted").forEach(function (sp) { if (/sample uplink/.test(sp.textContent)) { sp.remove(); } });
    sample.appendChild(hex);
    var fmt = $("formatterText").closest("details"); fmt.parentNode.insertBefore(sample, fmt);
    // Plainer button names (decided 2026-12-05): "setup file" as in the guided steps (not "config"), "decoder" as in the guided Paperwork step.
    // Renamed before they move: moved elements leave the page until placed, so $() would not find them.
    $("saveProfile").textContent = "Save setup file"; $("loadProfileBtn").textContent = "Load setup file";
    $("exportFormatter").textContent = "Things Stack decoder (.js)"; $("copyDecoder").textContent = "Copy decoder";
    var files = el("div", { "class": "row adv-files" });
    files.appendChild($("loadProfileBtn")); files.appendChild($("loadProfile"));
    // One Export menu (decided 2026-12-07, option A): a menu button whose items press v3's own buttons, kept hidden here,
    // so the files and messages are exactly v3's.
    var exp = [["saveProfile", "Setup file"], ["exportCsv", "Spreadsheet (CSV)"], ["exportSheet", "Printable sheet"], ["exportFormatter", "Decoder (.js)"], ["copyDecoder", "Copy decoder"]];
    var wrap = el("div", { "class": "adv-menu" });
    var mb = el("button", { id: "advExport", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "advExportMenu" }, "Export ▾");
    var menu = el("div", { id: "advExportMenu", role: "menu", "aria-label": "Export", hidden: "" });
    var hold = el("div", { hidden: "" });
    exp.forEach(function (x) {
      hold.appendChild($(x[0]));
      var it = el("button", { type: "button", role: "menuitem", tabindex: "-1", "data-for": x[0] }, x[1]);
      it.addEventListener("click", function () { close(true); $(x[0]).click(); });
      menu.appendChild(it);
    });
    function items() { return Array.prototype.slice.call(menu.querySelectorAll("[role=menuitem]")); }
    function open(focusLast) { menu.hidden = false; mb.setAttribute("aria-expanded", "true"); var i = items(); i[focusLast ? i.length - 1 : 0].focus(); }
    function close(back) { if (menu.hidden) { return; } menu.hidden = true; mb.setAttribute("aria-expanded", "false"); if (back) { mb.focus(); } }
    mb.addEventListener("click", function () { if (menu.hidden) { open(false); } else { close(true); } });
    mb.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); open(false); } else if (e.key === "ArrowUp") { e.preventDefault(); open(true); }
    });
    menu.addEventListener("keydown", function (e) {
      var i = items(), k = i.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); i[(k + 1) % i.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); i[(k - 1 + i.length) % i.length].focus(); }
      else if (e.key === "Home") { e.preventDefault(); i[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); i[i.length - 1].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") { close(false); }
    });
    document.addEventListener("click", function (e) { if (!wrap.contains(e.target)) { close(false); } });
    wrap.appendChild(mb); wrap.appendChild(menu);
    files.appendChild(wrap); files.appendChild(hold);
    var h2 = cfg.querySelector("h2");
    [head("Settings"), settings, head("Node"), node, head("Result"), $("genErrors"), $("genBody"), head("Files and paperwork"), files].reverse()
      .forEach(function (e) { h2.after(e); });
    oldRows.forEach(function (r) { if (r && !r.querySelector("input, button")) { r.remove(); } });
    $("secBus").appendChild($("modelsBox"));  // sensor types belong with the sensors
    // Decided 2026-12-07: the model buttons sit under the Sensor models fold-out, always visible, small;
    // Add sensor by hand stays (parity) but tucked away as a small button under the sensor list.
    $("newModel").textContent = "Add sensor model"; $("importModelsBtn").textContent = "Import sensor models"; $("exportModelsBtn").textContent = "Save sensor models";
    var mbtn = $("modelBtns"); mbtn.classList.add("adv-small");
    $("secBus").appendChild(mbtn);
    $("addSensor").textContent = "Add sensor without scanning"; $("addSensor").closest(".row").classList.add("adv-small");
  })();

  // Advanced jump links only scroll this page; the models link also opens its fold-out section.
  document.querySelectorAll(".adv-jump a").forEach(function (a) {
    a.addEventListener("click", function (e) {
      var t = document.querySelector(a.getAttribute("href"));
      if (!t) { return; }
      e.preventDefault();
      if (a.hasAttribute("data-open") && t.tagName === "DETAILS") { t.open = true; }
      t.scrollIntoView({ block: "start" });
      var f = t.matches("button, input, select, summary") ? t : t.querySelector("summary, button, input, select");
      if (f) { f.focus({ preventScroll: true }); }
    });
  });

  // ---- Start ----
  // Already connected (e.g. in the Advanced tab, or after Set up another node kept the link)? Skip the Connect step.
  // The optional saved setup file is read when chosen and applied when one of the start choices is pressed.
  function begin(mode, practice, auto) {
    st.loaded = null; st.auto = !!auto; autoBar();
    if (!practice) {
      if (st.file && Object.keys(st.file.json.models || {}).some(function (k) { return (st.file.json.models[k] || {}).practice; })) {
        box("gAlert", "bad", [el("strong", null, "That file was saved in practice mode."), "Its sensor types come from pretend sensors. Choose another file, or press Don't use it."]); return;
      }
      if (!(B.transport instanceof FakeNode)) { B.dropPractice(); }
    }
    if (st.file) {
      try { B.applyConfig(st.file.json, "Loaded " + st.file.name + "."); }
      catch (e) { box("gAlert", "bad", [el("strong", null, "That file couldn't be used."), "It isn't a setup file saved by this app (" + e.message + ")."]); return; }
      st.loaded = { name: st.file.name, count: st.file.json.sensors.length };
    }
    st.mode = mode; st.practice = practice;
    // Time hints describe a real node; the practice node is much quicker, so say so (decided 2026-12-04).
    document.querySelectorAll("#guided .g-time").forEach(function (e) { e.textContent = practice ? e.getAttribute("data-p") : e.getAttribute("data-t"); });
    var connectedKind = B.client ? (B.transport instanceof FakeNode) : null;
    var opened = st.loaded ? "Using the saved setup " + st.loaded.name + " (" + st.loaded.count + " sensor" + (st.loaded.count === 1 ? "" : "s") + "). " : "";
    if (B.client && connectedKind === practice) {
      show("check");
      box("gAlert", "ok", opened + "Using the node you're already connected to" + ($("nodeId").value ? " (" + $("nodeId").value + ")" : "") + ". To use a different node, go Back.");
      return;
    }
    if (st.auto) {
      $("gAutoName").value = $("nodeName").value;
      autoBar("ok", "From " + st.loaded.name + ". Type the name and PIN, then connect. After that the app carries on by itself and stops only when it needs you.");
      show("connect");
      return;
    }
    show("connect");
    if (opened) { box("gAlert", "ok", opened + "Now connect to the node."); }
  }
  function showStartFile() {
    var f = st.file;
    $("gStartFileName").textContent = f ? f.name + " (" + f.json.sensors.length + " sensor" + (f.json.sensors.length === 1 ? "" : "s") + ")" : "No file chosen.";
    $("gStartFileClear").hidden = !f;
    $("gStartOpen").textContent = f ? "Choose another file…" : "Choose a file…";
    $("gStartSetupHint").textContent = f ? "Connect, start from the saved setup, send it, test and print the paperwork." : "Connect, add sensors, send the settings, test and print the paperwork.";
    $("gStartCheckHint").textContent = f ? "Connect and check that the node matches the saved setup." : "Connect and check that its settings are all there.";
    $("gStartAuto").hidden = !f;
  }
  $("gStartFileClear").addEventListener("click", function () { st.file = null; showStartFile(); box("gAlert"); $("gStartOpen").focus(); });
  $("gStartSetup").addEventListener("click", function () { begin("setup", false); });
  $("gStartAuto").addEventListener("click", function () { begin("setup", false, true); });
  $("gStartCheck").addEventListener("click", function () { begin("check", false); });
  $("gStartPractice").addEventListener("click", function () { begin("setup", true); });
  $("gStartOpen").addEventListener("click", function () { $("gLoad").click(); });
  $("gLoad").addEventListener("change", function () {
    var f = $("gLoad").files[0]; if (!f) { return; }
    var r = new FileReader();
    r.onload = function () {
      try {
        var j = JSON.parse(r.result);
        if (!Array.isArray(j.sensors)) { throw new Error("This file has no sensor list."); }
        st.file = { name: f.name, json: j };
        box("gAlert");
        announce("Saved setup " + f.name + " chosen.");
      } catch (e) { st.file = null; box("gAlert", "bad", [el("strong", null, "That file couldn't be opened."), "It isn't a setup file saved by this app (" + e.message + ")."]); }
      showStartFile();
    };
    r.readAsText(f); $("gLoad").value = "";
  });

  // ---- 1 Connect ----
  var ENTER = {};
  ENTER.connect = function () {
    var p = st.practice;
    $("gNoBle").hidden = p || !!navigator.bluetooth;
    $("gPrefixField").hidden = p;
    $("gConnectLead").textContent = p ? "This is a pretend node with pretend sensors. Nothing real is changed." :
      "Press the button on the node for 1–3 seconds, then press Connect and choose your node from the list. Its name is the node ID on its label.";
    $("gPinHelp").textContent = p ? "The practice node's PIN is 123456." : "The 6 characters on the node's label. It is never saved.";
    // The practice PIN is not kept for a real node, nor a real node's PIN for practice.
    if (st.pinFor !== undefined && st.pinFor !== p) { $("gPin").value = ""; $("pin").value = ""; }
    st.pinFor = p;
    if (p && !$("gPin").value) { $("gPin").value = "123456"; }
    $("gPrefix").value = $("namePrefix").value;
    $("gAutoNameField").hidden = !st.auto;
    // Already connected: offer to carry on with this node instead of asking to connect again.
    var keep = $("gConnectKeep");
    if (keep) { keep.remove(); }
    if (B.client && (B.transport instanceof FakeNode) === p) {
      keep = el("button", { "class": "g-btn", id: "gConnectKeep", type: "button" }, "Continue with connected node");
      keep.addEventListener("click", function () { show("check", { back: true }); });
      $("gConnect").parentNode.insertBefore(keep, $("gConnect"));
      $("gConnect").classList.add("sec"); $("gConnect").textContent = "Connect to a different node";
    } else { $("gConnect").classList.remove("sec"); $("gConnect").textContent = "Connect"; }
  };
  $("gPin").addEventListener("input", stepButtons);
  $("gAutoName").addEventListener("input", function () { $("nodeName").value = $("gAutoName").value; stepButtons(); });
  $("gPin").addEventListener("keydown", function (e) { if (e.key === "Enter" && !$("gConnect").disabled) { e.preventDefault(); doConnect(false); } });
  $("gPrefix").addEventListener("input", function () { $("namePrefix").value = $("gPrefix").value; $("namePrefix").dispatchEvent(new Event("input")); });
  $("gConnect").addEventListener("click", function () { doConnect(false); });

  // Connect through the browser's Bluetooth list (or the practice node), PIN first, then firmware. Returns v3's result.
  async function connectNode() {
      if (B.client) { await dropOnPurpose(); }
      var p = st.practice;
      $(p ? "connFake" : "connBle").checked = true;
      $("connFake").dispatchEvent(new Event("change"));
      $("fakePin").checked = p; $("fakeNew").checked = p;
      $("autoScan").checked = false;   // the guided flow checks the node itself (its own step); quick mode is left as the user set it
      $("pin").value = $("gPin").value.trim();
      if (st.auto) { $("nodeName").value = $("gAutoName").value.trim(); }
      if (!p && !navigator.bluetooth) { throw new Error("Web Bluetooth is not available in this browser."); }
      B.setBusy(false);   // v3's connect manages its own busy flag
      var r = await B.connect();
      B.setBusy(true);
      updatePill();
      if (r.error) { throw new Error(r.error); }
      if (r.pin === false) { throw new Error("The node rejected the PIN."); }
      if (!r.ok) { throw new Error("Not connected"); }
      $("gNodeId").value = $("nodeId").value; st.keepBand = null;
      st.lastTraffic = Date.now();
      hideLink();   // a banner left from an earlier drop no longer applies
      return r;
  }
  function doConnect() {
    return work(async function () {
      var r = await connectNode();
      if (r.fw && r.fw.ok === false) { st.fwWarn = "This node's firmware (v" + r.fw.version + ") is older than v1.3.0. The setup may not work; ask the lab about updating it."; }
      else { st.fwWarn = null; }
      setTimeout(function () { show("check"); }, 0);
    });
  }

  // ---- 2 Check node ----
  function check0() {
    work(async function () {
      $("gCheckNow").textContent = "Looking for a new sensor at number 0…";
      var res = await detectSensors(B.client, [0], o().sensorTimeoutMs, null, o().idTimeoutMs, false);
      $("gCheckNow").textContent = "";
      st.checked0 = true;
      var unclear0 = res[0].noAnswer || res[0].garbled;
      if (!unclear0) { st.busKnown[0] = res[0].present; }
      st.unclear = (st.unclear || []).filter(function (r) { return r.address !== 0; }).concat(unclear0 ? [res[0]] : []);
      if (res[0].present) { st.found = [res[0]].concat(st.found.filter(function (r) { return r.address !== 0; })); }
      renderCheckResult();
      announce(res[0].present ? "A new sensor was found at number 0." : "Nothing at number 0.");
      if (!res[0].present && !unclear0) { box("gAlert", "ok", "Nothing answered at number 0."); }
    });
  }
  ENTER.check = function () {
    st.checked0 = false; st.found = null; st.unclear = []; closeLearn();
    $("gCheckResult").textContent = ""; $("gCheckBtns").textContent = ""; $("gCheckNow").textContent = "";
    if (st.fwWarn) { box("gCheckResult", "warn", st.fwWarn); }
    work(async function () {
      var prog = $("gCheckProg"), total = 51 + maxA();
      prog.max = total; prog.value = 0;
      $("gCheckNow").textContent = "Reading the node's settings…";
      var state = await readNodeState(B.client, function (d) { prog.value = d; });
      st.nodeSettings = state.settings;
      st.oldSlots = state.slots.filter(function (s) { return !isEmptyReply(s.command) || !isEmptyReply(s.dataconv) || !isEmptyReply(s.datacut); }).length;
      var addrs = []; for (var a = 1; a <= maxA(); a++) { addrs.push(a); }
      var res = await detectSensors(B.client, addrs, o().sensorTimeoutMs, function (i, n, addr) {
        prog.value = 51 + i;
        if (addr !== null && addr !== undefined) { $("gCheckNow").textContent = "Looking for a sensor at number " + addr + " (" + (i + 1) + " of " + n + ")…"; }
      }, o().idTimeoutMs, false);
      prog.value = total;
      st.busKnown = {}; res.forEach(function (r) { if (r.present || (!r.noAnswer && !r.garbled)) { st.busKnown[r.address] = r.present; } });
      st.unclear = res.filter(function (r) { return r.noAnswer || r.garbled; });   // didn't answer in time, or answered garbled: unknown, not empty
      st.found = res.filter(function (r) { return r.present; });
      st.unknown = st.found.filter(function (r) { return !r.catalogModel && r.mode && r.address >= 1; });
      $("gCheckNow").textContent = "";
      renderCheckResult();
    }, function () { ENTER.check(); }).then(function () {   // a drop mid-check: after Reconnect, check again
      // The check stopped with an error (e.g. no reply): offer Check again right here.
      if (st.found === null && st.step === "check" && !$("gCheckBtns").children.length) {
        var again = el("button", { "class": "g-btn", id: "gCheckAgain" }, "Check again");
        again.addEventListener("click", function () { ENTER.check(); });
        $("gCheckBtns").appendChild(again);
        $("gCheckNow").textContent = "";
      }
    });
  };
  function sensorLine(r) {
    if (r.address === 0) { return "Number 0: a new sensor that hasn't been given a number yet (" + (r.catalogModel ? CATALOG[r.catalogModel].label : r.id.vendor + " " + r.id.model) + ", serial " + r.id.serial + "). Give it one with Find sensor in the next step."; }
    if (r.catalogModel && r.mode) { return "Sensor " + r.address + ": " + CATALOG[r.catalogModel].label + ", serial " + r.id.serial + " (" + (r.mode === "concurrent" ? "read together" : "read one at a time") + ")"; }
    if (!r.catalogModel && r.mode) { return "Sensor " + r.address + ": a sensor type this app doesn't know yet (" + r.id.vendor + " " + r.id.model + ", serial " + r.id.serial + "). You can name its values in the next step."; }
    return "Sensor " + r.address + ": " + (r.catalogModel ? CATALOG[r.catalogModel].label : r.id.model) + ", serial " + r.id.serial + ". It answered but gave no reading; check its wiring.";
  }
  // A saved setup file was opened: say in plain words how it differs from what is on the wire (decided 2026-12-01).
  function modelName(key) { return CATALOG[key] ? CATALOG[key].label : key; }
  function onWire() { return st.found.filter(function (r) { return r.address >= 1 && r.address <= maxA(); }); }
  function extraOnWire() {
    var saved = cur().sensors;
    return onWire().filter(function (r) { return r.catalogModel && r.mode && !saved.some(function (s) { return s.address === r.address; }); });
  }
  function fileDiff() {
    var saved = cur().sensors, wire = onWire(), lines = [];
    saved.slice().sort(function (a, b) { return a.address - b.address; }).forEach(function (s) {
      var r = wire.filter(function (w) { return w.address === s.address; })[0];
      if (!r) { lines.push("Sensor " + s.address + " (" + modelName(s.model) + ") is in the saved setup but didn't answer."); return; }
      if (r.catalogModel && r.catalogModel !== s.model) { lines.push("Sensor " + s.address + " is a " + modelName(r.catalogModel) + "; the saved setup has a " + modelName(s.model) + "."); return; }
      // A type this browser doesn't know can't be the saved one when their model IDs differ.
      if (!r.catalogModel && CATALOG[s.model] && CATALOG[s.model].idModel && CATALOG[s.model].idModel !== r.id.model) { lines.push("Sensor " + s.address + " is a " + r.id.vendor + " " + r.id.model + "; the saved setup has a " + modelName(s.model) + "."); return; }
      if (s.serial && r.id && r.id.serial && s.serial !== r.id.serial) { lines.push("Sensor " + s.address + " has serial " + r.id.serial + "; the saved setup has " + s.serial + "."); }
    });
    wire.forEach(function (r) {
      if (saved.some(function (s) { return s.address === r.address; })) { return; }
      lines.push("Sensor " + r.address + " (" + (r.catalogModel ? modelName(r.catalogModel) : r.id.vendor + " " + r.id.model) + (r.id.serial ? ", serial " + r.id.serial : "") + ") is on the wire but not in the saved setup.");
    });
    var d = el("div", { "class": "g-msg " + (lines.length ? "warn" : "ok"), id: "gCheckDiff" });
    if (!lines.length) { d.appendChild(el("p", null, "The sensors found match the saved setup " + st.loaded.name + ".")); return d; }
    d.appendChild(el("p", null, "")).appendChild(el("strong", null, "The node's sensors differ from the saved setup " + st.loaded.name + ":"));
    var ul = el("ul"); lines.forEach(function (l) { ul.appendChild(el("li", null, l)); }); d.appendChild(ul);
    return d;
  }
  function renderCheckResult() {
    var out = $("gCheckResult"); out.textContent = "";
    if (st.fwWarn) { out.appendChild(el("div", { "class": "g-msg warn" }, st.fwWarn)); }
    var ul = el("ul");
    st.found.forEach(function (r) { ul.appendChild(el("li", null, sensorLine(r))); });
    var parts = [el("strong", null, st.found.length ? st.found.length + " sensor" + (st.found.length === 1 ? "" : "s") + " found" : "No sensors found yet.")];
    if (st.found.length) { parts.push(ul); }
    parts.push(st.oldSlots ? "The node already has a setup (" + st.oldSlots + " of 15 setting slots in use). Sending a new setup replaces it." : "The node has no setup stored yet.");
    var d = el("div", { "class": "g-msg ok" }); parts.forEach(function (p) { d.appendChild(typeof p === "string" ? el("p", null, p) : p); });
    out.appendChild(d);
    var unclear = st.unclear || [];
    if (unclear.length) {
      var w = el("div", { "class": "g-msg warn", id: "gCheckUnclear" });
      w.appendChild(el("p", null, "")).appendChild(el("strong", null, "Some sensor numbers couldn't be checked."));
      var wl = el("ul");
      unclear.forEach(function (r) {
        wl.appendChild(el("li", null, r.garbled && !r.present ? "Number " + r.address + " answered, but the reply was garbled." :
          "Number " + r.address + (r.present ? " answered, then the node stopped answering during its test reading." : " got no answer in time.")));
      });
      w.appendChild(wl);
      w.appendChild(el("p", null, "The node may have been busy sending data, or restarting. Press Check again before you continue."));
      out.appendChild(w);
    }
    // Numbers 1-9 are checked by default; number 0 (new, unnumbered sensors) only when asked.
    if (!st.checked0) {
      var z = el("button", { "class": "g-btn sec small", id: "gCheck0" }, "Also check number 0 (new sensors)");
      z.addEventListener("click", check0);
      out.appendChild(z);
    }
    var btns = $("gCheckBtns"); btns.textContent = "";
    var again = el("button", { "class": "g-btn sec", id: "gCheckAgain" }, "Check again");
    again.addEventListener("click", function () { ENTER.check(); });
    btns.appendChild(again);
    var usable = sensorsFromDetection(st.found);
    // Keeping what is on the node also keeps its reading interval and warm-up (shown and editable in Review).
    function useFound() {
      var p = cur(); p.sensors = usable;
      var ns = st.nodeSettings || {}, tdc = parseInt(ns.TDC, 10), vt = parseInt(ns["12VT"], 10);
      if (tdc > 0) { p.tdcMinutes = Math.round(tdc / 0.6) / 100000; }   // fine enough that the same AT+TDC comes back
      if (vt >= 0) { p.warmupMs = vt; }
      B.setProfile(p);
    }
    if (st.loaded) { out.appendChild(fileDiff()); }
    if (st.auto && st.step === "check") {
      var wire = onWire(), saved = cur().sensors, extras = wire.filter(function (r) { return !saved.some(function (s) { return s.address === r.address; }); });
      var miss = saved.filter(function (s) { var r = wire.filter(function (w) { return w.address === s.address; })[0]; return !r || r.catalogModel !== s.model || !r.mode; });
      if (unclear.length) { autoStop("Some sensor numbers couldn't be checked."); }
      else if (miss.length || extras.length) { autoStop("The sensors on the node don't match the file."); }
      else {
        var p = cur(), changed = [];
        p.sensors.forEach(function (s) {
          var r = wire.filter(function (w) { return w.address === s.address; })[0];
          if (r.id && r.id.serial && r.id.serial !== s.serial) { changed.push(s.address); s.serial = r.id.serial; }
        });
        B.setProfile(p);
        autoNext("review", "The sensors match the file" + (changed.length ? " (serial numbers taken from the sensors found: " + changed.join(", ") + ")" : "") + ". Checking the setup…");
      }
    }
    if (st.mode === "check") {
      var c = el("button", { "class": "g-btn" }, "Continue");
      c.addEventListener("click", function () {
        if (!st.loaded) { useFound(); }
        st.nameFirst = !st.loaded && unnamed().length > 0;   // Back from Review then leads to naming them
        if (cur().sensors.length) { show("review"); return; }
        show("sensors");   // none of the types is known: name them, or there is nothing to check the settings against
        box("gAlert", "warn", [el("strong", null, "Name the sensor values first."), "This app doesn't know " + (unnamed().length === 1 ? "this node's sensor" : "this node's sensors") + " yet. Name the values below, then press That's all my sensors. If you have this node's saved setup file, go back to the start and choose it instead: it already has the names."]);
      });
      btns.appendChild(c);
      return;
    }
    if (st.loaded) {
      var u = el("button", { "class": "g-btn sec" }, "Use the sensors found instead");
      u.addEventListener("click", function () { useFound(); st.loaded = null; show("sensors"); });
      var k = el("button", { "class": "g-btn" }, "Keep the opened setup (" + st.loaded.count + " sensors)");
      k.addEventListener("click", function () { show("sensors"); });
      btns.appendChild(u);
      var extra = extraOnWire();
      if (extra.length) {
        var x = el("button", { "class": "g-btn sec", id: "gCheckAddExtra" }, "Add the extra sensors to the saved setup");
        x.addEventListener("click", function () {
          var p = cur(); p.sensors = p.sensors.concat(sensorsFromDetection(extra)); B.setProfile(p); show("sensors");
        });
        btns.appendChild(x);
      }
      btns.appendChild(k);
      return;
    }
    var fresh = el("button", { "class": "g-btn sec" }, "Start fresh");
    fresh.addEventListener("click", function () { var p = cur(); p.sensors = []; B.setProfile(p); show("sensors"); });
    var keep = el("button", { "class": "g-btn" }, st.found.length ? "Keep these sensors" : "Continue");
    keep.addEventListener("click", function () { useFound(); show("sensors"); });
    btns.appendChild(fresh); btns.appendChild(keep);
  }

  // Sensors that answered but whose type is unknown, so they are not in the setup yet.
  function unnamed() {
    return (st.unknown || []).filter(function (r) { return !cur().sensors.some(function (s) { return s.address === r.address; }); });
  }

  // ---- 3 Add sensors ----
  function freeAddrs() {
    var used = {}; cur().sensors.forEach(function (s) { used[s.address] = true; });
    var out = []; for (var a = 1; a <= maxA(); a++) { if (!used[a]) { out.push(a); } }
    return out;
  }
  function fieldNames(key) { return CATALOG[key].fields.filter(function (f) { return !f.pad; }).map(function (f) { return f.name; }); }
  function renderSensorList() {
    var ul = $("gSensorList"); ul.textContent = "";
    var p = cur();
    p.sensors.slice().sort(function (a, b) { return a.address - b.address; }).forEach(function (s) {
      var li = el("li", { "class": "g-sensor" });
      li.appendChild(el("div", { "class": "g-num", "aria-hidden": "true" }, String(s.address)));
      var meta = el("div", { "class": "g-meta" });
      meta.appendChild(el("span", null, "Sensor " + s.address + ": " + (CATALOG[s.model] ? CATALOG[s.model].label : s.model)));
      meta.appendChild(el("small", null, (s.serial ? "Serial " + s.serial + " · " : "") + (CATALOG[s.model] ? fieldNames(s.model).join(", ") : "")));
      li.appendChild(meta);
      var rm = el("button", { "class": "g-btn sec small" }, "Remove");
      rm.setAttribute("aria-label", "Remove sensor " + s.address + " from this setup");
      rm.addEventListener("click", function () { p.sensors = p.sensors.filter(function (x) { return x !== s; }); B.setProfile(p); renderSensorList(); stepButtons(); });
      li.appendChild(rm);
      ul.appendChild(li);
    });
    $("gCount").textContent = "(" + p.sensors.length + " of up to " + maxA() + ")";
    var uk = $("gUnknownList"); uk.textContent = "";
    var learning = !$("gLearn").hidden && st.learnDet ? st.learnDet.address : null;   // its Learn panel is already open: no second warning
    // One note per sensor type: naming the values once adds every sensor of that type.
    var learningModel = learning !== null ? st.learnDet.id.model : null, groups = {}, order = [];
    st.unknown.filter(function (r) { return r.id.model !== learningModel && !p.sensors.some(function (s) { return s.address === r.address; }); }).forEach(function (r) {
      if (!groups[r.id.model]) { groups[r.id.model] = []; order.push(r.id.model); }
      groups[r.id.model].push(r);
    });
    order.forEach(function (mdl) {
      var g = groups[mdl], r = g[0], nums = g.map(function (x) { return x.address; });
      var who = g.length === 1 ? "Sensor " + nums[0] + " (" + r.id.vendor + " " + r.id.model + ") is a type" :
        "Sensors " + nums.slice(0, -1).join(", ") + " and " + nums[nums.length - 1] + " (" + r.id.vendor + " " + r.id.model + ") are a type";
      var d = el("div", { "class": "g-msg warn" });
      d.appendChild(el("p", null, who + " this app doesn't know yet." + (g.length > 1 ? " Name the values once for all of them." : "")));
      var b = el("button", { "class": "g-btn small" }, "Name its values");
      b.setAttribute("aria-label", "Name the values of " + r.id.vendor + " " + r.id.model);
      b.addEventListener("click", function () { openLearn(r); });
      d.appendChild(b); uk.appendChild(d);
    });
  }
  ENTER.sensors = function () { box("gFindMsg"); renderSensorList(); };
  $("gSensorsDone").addEventListener("click", function () { show("review"); });
  $("gFind").addEventListener("click", function () {
    work(async function () {
      box("gFindMsg", "ok", "Looking for a new sensor…");
      var c = B.client, op = o();
      var a0 = await identifyAt(c, 0, op.idTimeoutMs);
      var id0 = a0.id || null;
      if (a0.noAnswer) { box("gFindMsg", "warn", [el("strong", null, "The node didn't answer in time."), "It may be busy sending data. Wait a few seconds, then press Find sensor again."]); return; }
      if (a0.garbled) { box("gFindMsg", "warn", [el("strong", null, "A sensor answered, but its reply was garbled."), "Press Find sensor again. If this keeps happening, check the sensor's wiring."]); return; }
      if (!id0) {
        box("gFindMsg", "warn", [el("strong", null, "No new sensor found."), "Check that only one new sensor is connected and that its three wires are in the right terminals, then press Find sensor again."]);
        return;
      }
      var cands = freeAddrs(), res = null, to = null;
      for (var i = 0; i < cands.length; i++) {
        to = cands[i];
        st.pendingFind = { serial: id0.serial, to: to };
        box("gFindMsg", "ok", "Found a new sensor (serial " + id0.serial + "). Giving it number " + to + "…");
        res = await readdressSensor(c, 0, to, op.idTimeoutMs, op.sensorTimeoutMs, { before: id0, skipFreeCheck: st.busKnown[to] === false, checkOld: false });
        if (res.ok || !/already answers/.test(res.note)) { break; }
        st.busKnown[to] = true;
      }
      if (!res || !res.ok) {
        box("gFindMsg", "bad", [el("strong", null, "The sensor's number couldn't be changed."), res && (res.noAnswer || res.garbled) ? "The node didn't answer clearly (it may be busy sending data). Wait a few seconds, then press Find sensor again." :
          res && /answered at address 0|Nothing answered/.test(res.note) ? "It stopped answering. Check its wiring and press Find sensor again." :
          "Two sensors may be answering at the same number. Disconnect all but one new sensor and try again.", el("details", null)]);
        $("gFindMsg").querySelector("details").appendChild(el("summary", null, "Details"));
        $("gFindMsg").querySelector("details").appendChild(el("pre", null, res ? res.note : "no reply"));
        return;
      }
      st.busKnown[to] = true; st.busKnown[0] = false;
      box("gFindMsg", "ok", "Reading sensor " + to + "…");
      await addFoundSensor(c, to, res.id);
      st.pendingFind = null;
    }, findResume);
  });
  // After a drop during Find sensor: see where the sensor ended up (its new number or still 0) and carry on.
  function findResume() {
    var pf = st.pendingFind;
    if (!pf) { return; }
    work(async function () {
      var c = B.client, op = o();
      box("gFindMsg", "ok", "Checking where sensor " + pf.serial + " ended up…");
      var r = await tryCfgdev(c, "AT+CFGDEV=" + pf.to + "I!,0", op.idTimeoutMs);
      var id = parseId(r.reply, pf.to);
      if (r.timedOut) { st.pendingFind = null; box("gFindMsg", "warn", [el("strong", null, "The node didn't answer in time, so it isn't clear where the sensor ended up."), "Go Back to Checking the node and press Check again."]); return; }
      if (id && id.serial === pf.serial) { st.busKnown[pf.to] = true; await addFoundSensor(c, pf.to, id); st.pendingFind = null; return; }
      st.pendingFind = null;
      box("gFindMsg", "warn", [el("strong", null, "The sensor didn't get its new number."), "Press Find sensor again."]);
    }, findResume);
  }
  async function addFoundSensor(c, to, idAtTo) {
      var op = o();
      var det = await probeAddress(c, to, op.sensorTimeoutMs, op.idTimeoutMs, idAtTo);
      if (!det.catalogModel) {
        if (det.mode && det.data) { st.unknown.push(det); box("gFindMsg", "warn", "Sensor " + to + " is a type this app doesn't know yet. Name its values below."); openLearn(det); }
        else if (det.noAnswer) { box("gFindMsg", "warn", "The sensor is now number " + to + ", but the node stopped answering while reading it. Go Back and press Check again to add it."); }
        else { box("gFindMsg", "warn", "The sensor is now number " + to + " but gave no reading, so it can't be added. Check its wiring, or use the Advanced tab."); }
        return;
      }
      var es = sensorsFromDetection([det]);
      if (!es.length) { box("gFindMsg", "warn", "The sensor is now number " + to + " but gave no reading. Check its wiring and press Find sensor again."); return; }
      var p = cur(); p.sensors.push(es[0]); B.setProfile(p);
      renderSensorList();
      var d = box("gFindMsg", "ok", []);
      d.appendChild(el("p", null, "Found " + CATALOG[det.catalogModel].label + ", serial " + det.id.serial + ". It is now sensor " + to + "."));
      d.appendChild(el("p", null, freeAddrs().length ? "Connect the next new sensor and press Find sensor, or press That's all my sensors." : "That's the most sensors this setup can hold."));
      announce("Sensor " + to + " added.");
  }

  // Learn (plain): one value per number in the reading; the user names them. Divisor and size come from the reading.
  function openLearn(det) {
    st.learnDet = det;
    var d = proposeModel(det); d.practice = B.transport instanceof FakeNode;
    st.learnDraft = d;
    $("gLearn").hidden = false;
    $("gLearnTitle").textContent = "Name the values of " + d.label;
    $("gLearnLead").textContent = "This sensor sends " + d.fields.length + " number" + (d.fields.length === 1 ? "" : "s") + ". Give each one a short name (letters, digits and _ only), e.g. temperature_C. These names appear in ThingsBoard.";
    renderLearn([]);
    renderSensorList();
    $("gLearn").scrollIntoView({ block: "nearest" });
    $("gLearnRows").querySelector("input").focus();
  }
  function renderLearn(notes) {
    var d = st.learnDraft, tb = $("gLearnRows"); tb.textContent = "";
    d.fields.forEach(function (f, i) {
      var tr = el("tr");
      tr.appendChild(el("td", null, String(i + 1)));
      tr.appendChild(el("td", null, (f.seen || []).join(", ")));
      var td = el("td"), inp = el("input", { type: "text", "aria-label": "Name of value " + (i + 1) });
      inp.value = f.name; inp.addEventListener("input", function () { f.name = inp.value.trim(); learnCheck(notes); });
      td.appendChild(inp);
      // Could a reading go above the 2-byte limit? Yes = 4 bytes (decided 2026-12-04, option A: a plain question
      // about the sensor; "bytes" never shown). Not asked when 2 bytes can't hold this reading anyway.
      if (f.bigAsk === undefined) { f.bigAsk = f.bytes === 2; }
      if (f.bigAsk) {
        var q = el("label", { "class": "g-learnbig" }), cb = el("input", { type: "checkbox" });
        cb.checked = f.bytes === 4;
        cb.addEventListener("change", function () { f.bytes = cb.checked ? 4 : 2; learnCheck(notes); });
        q.appendChild(cb); q.appendChild(document.createTextNode(" Could this reading ever go above " + fieldMaxText({ bytes: 2, signed: f.signed, div: f.div }) + "?"));
        td.appendChild(q);
      }
      tr.appendChild(td);
      tb.appendChild(tr);
    });
    learnCheck(notes);
  }
  function learnCheck(notes) {
    var d = st.learnDraft, c = checkModel(d), parts = [];
    (notes || []).forEach(function (n) { parts.push(n); });
    c.errors.forEach(function (e) { parts.push(e); });
    box("gLearnMsg", c.errors.length ? "bad" : (notes && notes.length ? "warn" : "ok"), parts.length ? parts : null);
    $("gLearnSave").disabled = c.errors.length > 0;
    return c;
  }
  $("gLearnAgain").addEventListener("click", function () {
    var d = st.learnDraft;
    work(async function () {
      var r = await testRead(B.client, d.address, d.mode === "concurrent" ? "C" : "M", o().sensorTimeoutMs);
      if (!r.ok) { renderLearn(["The second reading didn't work (" + r.note + ")."]); return; }
      var notes = addReading(d, r.data).map(function (n) {
        return /decimals/.test(n) ? "The sensor printed a different number of decimal places this time. The values may be scaled wrongly; ask the lab before using this sensor." : n;
      });
      renderLearn(notes.length ? notes : ["Second reading matches the first."]);
    });
  });
  $("gLearnCancel").addEventListener("click", function () { $("gLearn").hidden = true; st.learnDraft = null; renderSensorList(); });
  $("gLearnSave").addEventListener("click", function () {
    var d = st.learnDraft, det = st.learnDet;
    if (learnCheck().errors.length) { return; }
    var key = registerModel(d);
    B.saveModels([key]);
    // Every waiting sensor of the same type is added too (they share the model, e.g. three Solyx 14).
    var same = st.unknown.filter(function (r) { return r.address === det.address || (r.id && det.id && r.id.model === det.id.model && r.mode); });
    if (!same.some(function (r) { return r.address === det.address; })) { same.push(det); }
    st.unknown = st.unknown.filter(function (r) { return same.indexOf(r) < 0; });
    var p = cur(), added = [];
    same.sort(function (a, b) { return a.address - b.address; }).forEach(function (r) {
      r.catalogModel = key;
      p.sensors = p.sensors.filter(function (s) { return s.address !== r.address; });
      if (r.address >= 1 && r.address <= maxA()) {
        p.sensors.push({ address: r.address, model: key, mode: r.mode, serial: r.id.serial, ttt: r.ttt, values: d.fields.length });
        added.push(r.address);
      }
    });
    p.sensors.sort(function (a, b) { return a.address - b.address; });
    B.setProfile(p);
    $("gLearn").hidden = true; st.learnDraft = null;
    renderSensorList(); stepButtons();
    var nums = added.length === 1 ? "sensor " + added[0] : "sensors " + added.slice(0, -1).join(", ") + " and " + added[added.length - 1];
    box("gFindMsg", "ok", "Saved the sensor type " + d.label + (added.length ? " and added " + nums : "") + ". " + (d.practice ? "It is for practice only: the app forgets it when you use a real node." : "Sensors of this type will be recognised from now on."));
  });

  // ---- 4 Review ----
  ENTER.review = function () {
    var p = cur();
    var preset = ["5", "10", "15", "20", "30", "60"].indexOf(String(p.tdcMinutes)) >= 0;
    $("gInterval").value = preset ? String(p.tdcMinutes) : "other";
    $("gIntervalOtherField").hidden = preset; $("gIntervalOther").value = p.tdcMinutes;
    $("gWarmup").value = p.warmupMs / 1000;
    $("gNodeName").value = $("nodeName").value; $("gSite").value = $("site").value; $("gNodeId").value = $("nodeId").value;
    st.prevModes = null; box("gReviewSuggest");
    reviewRefresh(true);
    if (st.auto) {
      if (!B.gen || B.gen.errors.length) { autoStop("The setup has a problem."); }
      else if (!$("gNodeName").value.trim()) { autoStop("The node needs a name."); }
      else { autoNext("send", "The setup is ready. Sending it to the node…"); }
    }
  };
  function setTdc() {
    var v = $("gInterval").value === "other" ? parseFloat($("gIntervalOther").value) : parseFloat($("gInterval").value);
    var p = cur(); p.tdcMinutes = v; B.setProfile(p); reviewRefresh(false);
  }
  $("gInterval").addEventListener("change", function () { $("gIntervalOtherField").hidden = $("gInterval").value !== "other"; setTdc(); });
  $("gIntervalOther").addEventListener("input", setTdc);
  $("gWarmup").addEventListener("input", function () { var p = cur(); p.warmupMs = Math.round(parseFloat($("gWarmup").value) * 1000); B.setProfile(p); reviewRefresh(false); });
  [["gNodeName", "nodeName"], ["gSite", "site"], ["gNodeId", "nodeId"]].forEach(function (pair) {
    $(pair[0]).addEventListener("input", function () { $(pair[1]).value = $(pair[0]).value; });
  });
  function reviewRefresh(autoSuggest) {
    var gen = B.refresh();
    // Read-mode suggestion: applied automatically, with Undo (decided).
    if (autoSuggest && gen.errors.length && gen.suggestion) {
      var p = cur(), sg = gen.suggestion;
      st.prevModes = {}; p.sensors.forEach(function (s) { st.prevModes[s.address] = s.mode; s.mode = sg.modes[s.address]; });
      gen = B.setProfile(p);
      var d = box("gReviewSuggest", "warn", [el("strong", null, "Some sensors will be read one at a time."),
        "The node can read up to " + (15 - p.sensors.length) + " of these sensors together. Sensors " + sg.sequential.join(", ") + " will be read one after another instead. Each reading takes about " + sg.waitS + " s."]);
      var u = el("button", { "class": "g-btn sec small" }, "Undo");
      u.addEventListener("click", function () { var q = cur(); q.sensors.forEach(function (s) { if (st.prevModes[s.address]) { s.mode = st.prevModes[s.address]; } }); st.prevModes = null; B.setProfile(q); box("gReviewSuggest"); reviewRefresh(false); });
      d.appendChild(u);
    }
    var errs = gen.errors.map(function (e) {
      if (/command slots/.test(e)) { return "Too many sensors are set to be read together: the node can't hold that many settings."; }
      if (/Add at least one sensor/.test(e)) { return "Add at least one sensor first (go Back)."; }
      if (/Sampling interval/.test(e)) { return "Choose how often to take a reading (1 minute or more, up to 24 days)."; }
      if (/warm-up/.test(e)) { return "Enter the sensor warm-up in seconds (0 or more): how long the sensors get power before each reading."; }
      return e;
    });
    if (gen.errors.length && gen.suggestion && !st.prevModes) {
      var d2 = box("gReviewErrors", "bad", errs);
      var again = el("button", { "class": "g-btn small" }, "Read some sensors one at a time (recommended)");
      again.addEventListener("click", function () { reviewRefresh(true); });
      d2.appendChild(again);
    } else { box("gReviewErrors", "bad", errs.length ? errs : null); }
    var ul = $("gReviewList"); ul.textContent = "";
    cur().sensors.slice().sort(function (a, b) { return a.address - b.address; }).forEach(function (s) {
      var li = el("li", { "class": "g-sensor" });
      li.appendChild(el("div", { "class": "g-num", "aria-hidden": "true" }, String(s.address)));
      var meta = el("div", { "class": "g-meta" });
      meta.appendChild(el("span", null, "Sensor " + s.address + ": " + (CATALOG[s.model] ? CATALOG[s.model].label : s.model) + " · " + (s.mode === "concurrent" ? "read together" : "read one at a time")));
      meta.appendChild(el("small", null, (CATALOG[s.model] ? fieldNames(s.model).join(", ") : "") + (s.serial ? " · serial " + s.serial : "")));
      li.appendChild(meta); ul.appendChild(li);
    });
    if (!gen.errors.length) {
      var pct = Math.min(100, Math.round(100 * gen.budget.bytes / gen.budget.limit));
      $("gBarFill").style.width = pct + "%";
      $("gBar").setAttribute("aria-label", "Data size " + gen.budget.bytes + " of " + gen.budget.limit + " bytes");
      $("gBarText").textContent = gen.budget.bytes + " of " + gen.budget.limit + " bytes per reading, " + gen.budget.slotsUsed + " of " + gen.budget.slotLimit + " setting slots.";
      var warns = gen.warnings.filter(function (w) { return !/55 bytes/.test(w); }).map(function (w) {   // the 55-byte note was taken off Review (2026-12-02); the Test step still says when it checks only part
        if (/not bench-verified/.test(w)) { return w.replace(/^Address (\d+): /, "Sensor $1: ").replace("is not bench-verified.", "hasn't been tested by the lab yet."); }
        return w;
      });
      unnamed().forEach(function (r) {
        warns.push("Sensor " + r.address + " (" + (r.id.vendor + " " + r.id.model).trim() + ") is connected but not in this setup, so its readings won't be sent. Go Back and name its values to add it.");
      });
      box("gReviewWarn", "warn", warns.length ? warns : null);
      $("gTechId").textContent = "Setup ID " + gen.configId + " (matches the paperwork).";
      $("gTechCmds").textContent = gen.commands.join("\n");
      $("gTechFmt").textContent = gen.formatter;
    } else { $("gBarFill").style.width = "0"; $("gBarText").textContent = ""; box("gReviewWarn"); }
    stepButtons();
  }
  $("gReviewNext").addEventListener("click", function () {
    if (!$("gNodeName").value.trim()) { $("gNodeName").focus(); box("gAlert", "warn", "Give the node a name first: it is used to name the paperwork files."); return; }
    show("send");
  });

  // ---- 5 Send ----
  ENTER.send = function () {
    var check = st.mode === "check";
    $("gSendTitle").textContent = check ? "Check the node's settings" : "Send the setup to the node";
    $("gSendLead").textContent = check ? "Compares every setting on the node with this setup." : "First a quick look at what will change, then the setup is sent and every setting is read back to check it.";
    box("gSendResult"); $("gSendBtns").textContent = ""; $("gSendProg").hidden = true;
    if (!B.gen || B.gen.errors.length) { box("gSendSummary", "bad", "The setup has problems. Go Back to Review."); return; }
    work(async function () {
      box("gSendSummary", "ok", "Reading the node's settings…");
      var rows = diffState(await readNodeState(B.client, sendProg), B.gen.expected), s = summarize(rows);
      st.net = await readNetwork(B.client);
      $("gSendProg").hidden = true;
      if (check) {
        reportVerify(rows, true);
        return;
      }
      var nt = netText(false), same = s.ok === rows.length;
      box("gSendSummary", same && !nt ? "ok" : "warn", [same ? "The node already has exactly this setup. You can still send it again." :
        (s.change + s.new) + " setting" + (s.change + s.new === 1 ? "" : "s") + " will change" + (s.stale ? " and " + s.stale + " old setting" + (s.stale === 1 ? "" : "s") + " will be cleared" : "") + ". " + s.ok + " already match."].concat(nt ? [el("p", null, nt)] : []));
      sendButtons(false);
      if (st.auto) { setTimeout(function () { if (st.auto && st.step === "send") { doSend(); } }, 0); }
    }, function () { ENTER.send(); });
  };
  function sendProg(d, t) { var p = $("gSendProg"); p.hidden = false; p.max = t; p.value = d; }
  function sendButtons(again) {
    var b = $("gSendBtns"); b.textContent = "";
    var send = el("button", { "class": "g-btn", id: "gSendGo" }, again ? "Send again" : "Send to node");
    send.addEventListener("click", doSend);
    b.appendChild(send);
  }
  // Bench 2026-12-08: after a factory reset the node's sub-band was 0, so it never joined our network, and a node
  // that isn't on the network reads DR=0 whatever was sent ("1 of 51 settings didn't save", which stopped the
  // automatic setup). The Send step checks the network first, fixes the sub-band (with a restart), and waits for
  // the node to join before it checks the settings.
  function wrongSubband() { return !!(st.net && st.net.subband !== null && st.net.subband !== undefined && st.net.subband !== LAB_SUBBAND && st.net.subband !== st.keepBand); }
  function netText(after) {
    if (wrongSubband()) {
      return "The node's network setting (sub-band) is " + st.net.subband + ", but our network uses " + LAB_SUBBAND + ". " +
        (st.net.joined ? "The node is on a network now, so it may belong to another lab. " : "This happens after a factory reset, and the node can't join our network until it is changed. ") +
        "When you send, the app asks whether to change it.";
    }
    if (st.net && st.net.joined === false) {
      return after ? "The node hasn't joined the network, so its data rate reads 0. Check that a gateway is in range and that the node is registered in The Things Stack, then press Send again."
                   : "The node isn't on the network yet. Sending still works; the app waits for it to join before checking.";
    }
    return "";
  }
  async function waitJoin() {
    var started = Date.now(), limit = window.__testJoinMs || 120000;
    while (st.net && st.net.joined === false && Date.now() - started < limit) {
      box("gSendResult", "ok", "Waiting for the node to join the network (usually under a minute)… " + Math.round((Date.now() - started) / 1000) + " s");
      await sleep(st.practice ? 500 : (window.__testRetryMs || 5000));
      st.net = await readNetwork(B.client);
    }
  }
  // Another lab's network may use another sub-band, so it is only changed after asking (decided 2026-12-22).
  function askSubband() {
    if (!wrongSubband()) { return; }
    if (!window.confirm("Change the node's sub-band from " + st.net.subband + " to " + LAB_SUBBAND + "?\n\nOK: the node is for the ECU Water Resources Center network, which uses " + LAB_SUBBAND + ". The node restarts (about a minute more).\nCancel: leave it at " + st.net.subband + ", e.g. for another lab's network. The setup is still sent.")) {
      st.keepBand = st.net.subband;
      B.log("i", "Guided: the sub-band was left at " + st.keepBand + ".");
    }
  }
  function doSend() {
    work(async function () {
      st.keepBand = null; askSubband();
      if (wrongSubband()) {
        box("gSendResult", "ok", "Setting the network sub-band to " + LAB_SUBBAND + " and restarting the node…");
        await B.client.command("AT+CHE=" + LAB_SUBBAND);
        var rs = await B.restartNode("ATZ");
        if (!rs.ok) { throw new Error("Not connected: the node didn't come back after the restart."); }
        st.net = await readNetwork(B.client);
      }
      box("gSendResult", "ok", st.practice ? "Sending…" : "Sending… (about 10 s)");
      var warnings = await pushCommands(B.client, B.gen.commands, sendProg);
      await waitJoin();
      box("gSendResult", "ok", "Checking every setting…");
      var rows = diffState(await readNodeState(B.client, sendProg), B.gen.expected);
      $("gSendProg").hidden = true;
      var bad = rows.filter(function (r) { return r.status !== "ok"; }).length;
      B.log("i", "Guided: sent config " + B.gen.configId + (bad ? " (" + bad + " of " + rows.length + " settings didn't save)" : "") + (warnings.length ? " (node notes: " + warnings.join(" | ") + ")" : "") + ".");
      reportVerify(rows, false);
    }, function () { ENTER.send(); });   // a drop mid-send: after Reconnect, look at the node again, then Send again
  }
  function reportVerify(rows, checkOnly) {
    var bad = rows.filter(function (r) { return r.status !== "ok"; });
    $("gSendBtns").textContent = "";
    if (!bad.length) {
      st.sent = true;
      box(checkOnly ? "gSendSummary" : "gSendResult", "ok", [el("strong", null, "All " + rows.length + " settings " + (checkOnly ? "match this setup." : "saved and checked."))]);
      var n = el("button", { "class": "g-btn" }, "Continue to the test reading");
      n.addEventListener("click", function () { show("test"); });
      $("gSendBtns").appendChild(n);
      announce("All settings checked.");
      if (!checkOnly) { autoNext("test", "All settings saved and checked. Now the test reading."); }
      return;
    }
    autoStop("Some settings didn't save.");
    var ul = el("ul"); bad.slice(0, 12).forEach(function (r) { ul.appendChild(el("li", null, r.label + ": node has " + (r.current || "(empty)") + ", should be " + r.desired)); });
    if (bad.length > 12) { ul.appendChild(el("li", null, "… and " + (bad.length - 12) + " more")); }
    var det = el("details"); det.appendChild(el("summary", null, "Details")); det.appendChild(ul);
    box(checkOnly ? "gSendSummary" : "gSendResult", checkOnly ? "warn" : "bad", [el("strong", null, bad.length + " of " + rows.length + " settings " + (checkOnly ? "don't match this setup." : "didn't save.")),
      netText(true) || (checkOnly ? "Send this setup to the node to fix them." : "Press Send again. If it keeps failing, move closer to the node."), det]);
    sendButtons(!checkOnly);
    if (checkOnly) { $("gSendGo").textContent = "Send this setup to the node"; }
  }

  // ---- 6 Test reading ----
  // Bench 2026-12-01: pressing the node's button while connected drops Bluetooth at once (and turns it back on).
  // So: read the last stored record BEFORE the press, expect the drop, reconnect to the same node by itself
  // (no Bluetooth list), then look for the new record. If the quick reconnect fails, the Reconnect banner takes
  // over and the check carries on after it.
  ENTER.test = function () {
    st.tested = false; st.expectDrop = null; st.testBefore = undefined;
    box("gTestResult");
    $("gTestPressed").hidden = false;
    if (st.practice) {
      $("gTestLead").textContent = "On a real node you would press its button now. Here, press the button below to make the practice node take a reading.";
      $("gTestPressed").textContent = "Press the practice node's button";
    } else {
      $("gTestLead").textContent = "Press the node's button once (1–3 seconds): the node takes a new reading, and its Bluetooth link drops for a moment. That's normal; the app reconnects by itself and checks the new reading.";
      $("gTestPressed").hidden = true;
      armTest();   // notes the last stored reading first, so the new one can be told apart
    }
  };
  // Bench 2026-12-01: for about 15 s after the press the node is reading its sensors and sending; it answers
  // AT_BUSY_ERROR (or nothing). That returns {busy: true} so the caller just tries again.
  async function lastRecord() {
    var r;
    try { r = await B.client.command("AT+PLDTA=10,0", 10000); }
    catch (e) { if (/Not connected/i.test(e.message)) { throw e; } return { busy: true }; }
    if (!r.ok) { return { busy: true }; }
    var recs = parseStoredRecords(r.raw.join("\n"));
    return recs.length ? recs[recs.length - 1] : null;
  }
  // The newest record before the press; tries again while the node is busy.
  async function baseline() {
    for (var k = 0; k < 5; k++) {
      var r = await lastRecord();
      if (!r || !r.busy) { return r; }
      box("gTestResult", "ok", "The node is busy. Trying again…");
      await sleep(st.practice ? 300 : 4000);
    }
    throw new Error("The node stayed busy and didn't list its stored readings.");
  }
  function isNew(r, before) { return r && !r.busy && (!before || r.time !== before.time || r.first !== before.first || r.len !== before.len); }
  // Look for a record newer than the one noted before the press, for up to a minute (the node powers and reads
  // its sensors first).
  async function waitForRecord() {
    var rec = null, started = Date.now();
    while (Date.now() - started < 60000) {
      var r = await lastRecord();
      if (isNew(r, st.testBefore)) { rec = r; break; }
      box("gTestResult", "ok", (r && r.busy ? "The node is still sending its reading… " : "Waiting for the node's new reading… ") + Math.round((Date.now() - started) / 1000) + " s");
      await sleep(st.practice ? 300 : 4000);
    }
    st.expectDrop = null;
    if (!rec) {
      box("gTestResult", "warn", [el("strong", null, "No new reading was stored."), st.practice ? "Press the practice node's button again." : "The node may not have noticed the button press. Press Test again, then press the node's button again (1–3 seconds)."]);
      $("gTestPressed").textContent = st.practice ? "Press it again" : "Test again";
      $("gTestPressed").hidden = false;
      return;
    }
    judgeRecord(rec);
  }
  function checkAfterPress() { work(waitForRecord, checkAfterPress); }
  $("gTestPressed").addEventListener("click", function () {
    if (st.practice) {
      work(async function () {
        box("gTestResult", "ok", "Noting the last stored reading…");
        st.testBefore = await baseline();
        B.transport.pressButton();
        await waitForRecord();
      });
      return;
    }
    armTest();
  });
  // Real node: note the last stored reading, then wait for the button press (and the drop it causes).
  function armTest() {
    $("gTestPressed").hidden = true;
    work(async function () {
      box("gTestResult", "ok", "Noting the last stored reading…");
      st.testBefore = await baseline();
      // Now wait for the press. The drop it causes is expected: reconnect quietly, then check.
      st.expectDrop = function () {
        st.expectDrop = null;
        work(async function () {
          // Bench 2026-12-01: the node reads its sensors and sends for about 15 s after the press and doesn't answer
          // the PIN meanwhile, so wait that out before reconnecting (its Bluetooth is back after ~3 s).
          var wait = window.__testSettleMs || 15000;   // tests shorten it
          for (var left = wait; left > 0; left -= 1000) {
            box("gTestResult", "ok", "Button press seen. The node is taking its reading and sending it… " + Math.ceil(left / 1000) + " s");
            await sleep(Math.min(1000, left));
          }
          box("gTestResult", "ok", "Reconnecting to the node…");
          var r = null;
          for (var i = 0; i < 6 && !(r && r.ok); i++) {
            if (i > 0) { await sleep(window.__testRetryMs || 3000); }   // tests shorten it
            r = await B.reconnect();
          }
          if (!r || !r.ok) {
            st.resume = checkAfterPress;
            showLink({ what: "The app couldn't reconnect by itself after the button press.", why: "", todo: "Press Reconnect (or Choose the node again). The test reading is checked right after.", raw: (r && r.error) || "", reconnect: true });
            return;
          }
          updatePill();
          await waitForRecord();
        }, checkAfterPress);
      };
      var d = box("gTestResult", "ok", [el("strong", null, "Now press the node's button once (1–3 seconds)."), "The Bluetooth link will drop for a moment; the app reconnects by itself."]);
      var nodrop = el("button", { "class": "g-btn sec small", id: "gTestNoDrop", type: "button" }, "The link didn't drop: check now");
      nodrop.addEventListener("click", function () { st.expectDrop = null; checkAfterPress(); });
      d.appendChild(nodrop);
    }, armTest);
  }
  function judgeRecord(rec) {
    var gen = B.gen, want = gen.budget.bytes;
    var parts = [], ok = true;
    if (rec.len !== want && !(want > STORED_RECORD_MAX && rec.len >= STORED_RECORD_MAX && rec.len < want)) {   // a long payload is stored cut short
      ok = false;
      parts.push(el("strong", null, "The reading is " + rec.len + " bytes but should be " + want + "."));
      parts.push(rec.len > want ? "This usually means old settings are still on the node. Go Back and send the setup again." : "Some sensors may not have answered. Check their wiring and try again.");
    }
    var out = decodeRecord(cur(), gen, rec.bytes.slice(0, want));   // only values that are completely in the record
    if (out.error) { ok = false; parts.push("The decoder failed: " + out.error); }
    var table = el("table", { "class": "g-table" }), head = el("tr");
    ["Value", "Reading"].forEach(function (h) { head.appendChild(el("th", null, h)); });
    table.appendChild(head);
    var data = out.data;
    Object.keys(data).forEach(function (k) { var tr = el("tr"); tr.appendChild(el("td", null, k)); tr.appendChild(el("td", null, String(data[k]))); table.appendChild(tr); });
    out.zero.forEach(function (a) { ok = false; parts.push("Sensor " + a + " sent no reading (all zeros). Check its wiring, then press the button again."); });
    if (want > STORED_RECORD_MAX && rec.len < want) { parts.push("The node keeps only the first " + rec.len + " of " + want + " bytes, so only part of this reading was checked here. Check the rest in The Things Stack."); }
    if (ok) { parts.unshift(el("strong", null, "The test reading looks right: " + rec.len + " bytes. Check that the values below make sense.")); }
    parts.push(table);
    box("gTestResult", ok ? "ok" : "warn", parts);
    st.tested = true; stepButtons();
    $("gTestPressed").hidden = false;
    $("gTestPressed").textContent = st.practice ? "Press it again" : "Test again";
    announce(ok ? "Test reading looks right." : "Test reading has problems.");
    if (st.auto) {
      if (ok) { autoNext("paperwork", "The test reading looks right. Save the paperwork for this node."); st.autoDone = true; }
      else { autoStop("The test reading has a problem."); }
    }
  }
  $("gTestNext").addEventListener("click", function () { show("paperwork"); });
  $("gTestSkip").addEventListener("click", function () {
    if (!window.confirm("Skip the test reading?\n\nWithout it, nobody has checked that this node really sends the right data. Only skip if you will test it later.")) { return; }
    B.log("i", "Guided: test reading skipped.");
    st.expectDrop = null;
    if (st.auto) { st.auto = false; autoBar("warn", "The setup was sent and checked, but the test reading was skipped. Test this node before you rely on it."); }
    show("paperwork");
  });

  // ---- 7 Paperwork (the Advanced tab's exports, so the files are identical) ----
  ENTER.paperwork = function () {
    box("gPaperMsg", "", "");
    if (st.auto) { st.auto = false; autoBar("ok", "Done: the node is set up and its test reading looks right. Save the paperwork below."); }
    $("gPaperLead").textContent = "Save these for node " + ($("nodeName").value || "(no name)") + ". Setup ID " + (B.gen ? B.gen.configId : "") + ".";
  };
  [["gPaperSheet", "exportSheet"], ["gPaperCsv", "exportCsv"], ["gPaperConfig", "saveProfile"], ["gPaperFormatter", "exportFormatter"]].forEach(function (pair) {
    $(pair[0]).addEventListener("click", function () { $(pair[1]).click(); });
  });
  $("gPaperCopy").addEventListener("click", function () {
    $("copyDecoder").click();
    box("gPaperMsg", "ok", "Copied. Paste it into this device's Uplink formatter (Custom JavaScript) in The Things Stack.");
  });
  function closeLearn() { $("gLearn").hidden = true; st.learnDraft = null; st.learnDet = null; }
  $("gAnother").addEventListener("click", function () {
    work(async function () {
      if (B.client) { await dropOnPurpose(); }
      B.setProfile({ tdcMinutes: cur().tdcMinutes, warmupMs: cur().warmupMs, sensors: [] });
      $("nodeName").value = ""; $("site").value = ""; $("nodeId").value = "";
      $("gPin").value = ""; $("pin").value = ""; closeLearn(); st.pendingFind = null;   // the next node has its own PIN and sensors
      st.found = []; st.unknown = []; st.busKnown = {}; st.loaded = null; st.sent = false; st.tested = false;
      updatePill();
    }).then(function () { show("start"); });
  });

  // ---- Advanced: an "i" next to Quick mode with a short explanation (hover, keyboard focus, or tap) ----
  (function () {
    var qm = $("quickMode").closest("label");
    var wrap = el("span", { "class": "adv-tipwrap" });
    var btn = el("button", { type: "button", "class": "adv-info", id: "quickInfo", "aria-label": "What is quick mode?", "aria-describedby": "quickTip", "aria-expanded": "false" }, "i");
    var tip = el("span", { role: "tooltip", id: "quickTip", "class": "adv-tip" },
      "Quick mode skips some checks to save time: Scan bus only identifies sensors (no read test), an address change trusts the sensor's own reply instead of checking again, and Push skips reading every setting back. Use it only when you know the setup is right; press Verify afterwards.");
    btn.addEventListener("click", function () { var open = wrap.classList.toggle("open"); btn.setAttribute("aria-expanded", String(open)); });
    btn.addEventListener("keydown", function (e) { if (e.key === "Escape") { wrap.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); } });
    document.addEventListener("click", function (e) { if (!wrap.contains(e.target)) { wrap.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); } });
    wrap.appendChild(btn); wrap.appendChild(tip);
    qm.parentNode.insertBefore(wrap, qm.nextSibling);
  })();

  // ---- Advanced: common commands as one dropdown (2026-11-30) ----
  // The dropdown drives v3's own command buttons (kept, hidden), so confirmations, the {a} address,
  // history and the saved custom buttons all behave exactly as in v3: Send = click, Put in box = shift+click,
  // Remove = the custom button's right-click.
  (function () {
    var bar = el("div", { "class": "row adv-cmds" });
    var lab = el("label", { "for": "advCmd" }, "Command ");
    var sel = el("select", { id: "advCmd" });
    var send = el("button", { id: "advCmdSend", "class": "primary", type: "button" }, "Send");
    var edit = el("button", { id: "advCmdEdit", type: "button", title: "Put the command in the box to edit it before sending" }, "Put in box");
    var rm = el("button", { id: "advCmdRemove", "class": "danger", type: "button", hidden: "" }, "Remove");
    bar.appendChild(lab); bar.appendChild(sel); bar.appendChild(send); bar.appendChild(edit); bar.appendChild(rm);
    $("cmdBtns").parentNode.insertBefore(bar, $("cmdBtns"));
    var targets = [];
    function rebuild() {
      var keep = sel.value;
      sel.textContent = ""; targets = [];
      [["cmdBtns", "Common commands"], ["cmdCustom", "Your saved commands"]].forEach(function (g) {
        var btns = $(g[0]).querySelectorAll("button");
        if (!btns.length) { return; }
        var og = el("optgroup", { label: g[1] });
        btns.forEach(function (b) {
          var i = targets.length; targets.push({ b: b, custom: g[0] === "cmdCustom" });
          og.appendChild(el("option", { value: String(i) }, b.textContent + (b.classList.contains("danger") ? " (asks first)" : "")));
        });
        sel.appendChild(og);
      });
      if (keep && targets[parseInt(keep, 10)]) { sel.value = keep; }
      sync();
    }
    function cur() { return targets[parseInt(sel.value, 10)]; }
    function sync() {
      var t = cur();
      send.disabled = edit.disabled = !t || t.b.disabled;
      rm.hidden = !(t && t.custom); rm.disabled = !t || t.b.disabled;
      sel.title = t ? t.b.title : "";
    }
    sel.addEventListener("change", sync);
    send.addEventListener("click", function () { var t = cur(); if (t) { t.b.click(); } });
    edit.addEventListener("click", function () { var t = cur(); if (t) { t.b.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); } });
    rm.addEventListener("click", function () { var t = cur(); if (t) { t.b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); } });
    // Labels follow the address picker, buttons come and go (saved commands) and get enabled on connect.
    new MutationObserver(rebuild).observe($("cmdBtns"), { childList: true, subtree: true, characterData: true });
    new MutationObserver(rebuild).observe($("cmdCustom"), { childList: true, subtree: true });
    new MutationObserver(sync).observe($("cmdBtns"), { attributes: true, subtree: true, attributeFilter: ["disabled"] });
    new MutationObserver(sync).observe($("cmdCustom"), { attributes: true, subtree: true, attributeFilter: ["disabled"] });
    rebuild();
  })();

  // ---- Advanced: Console panel grouped (decided 2026-12-07, option A) ----
  // Headings as in the Config panel: Common commands (Command + Sensor, then Send / Edit first / Remove), Type a
  // command (box, Wait (s), Send, then Add to the Command list), and Log (Clear · Copy beside the heading; the log
  // fills the rest). Only v3's own elements move; IDs and behaviour are unchanged.
  (function () {
    var sec = $("secConsole"), h2 = sec.querySelector("h2");
    function head(t) { return el("h3", { "class": "adv-sub" }, t); }
    var typed = $("consoleInput").closest(".row"), addrLabel = $("cmdAddr").closest("label"), oldAddrRow = addrLabel.parentNode;
    var bottom = $("clearLog").closest(".row");
    // Common commands: the sensor number sits beside the command it fills in.
    if (addrLabel.firstChild && addrLabel.firstChild.nodeType === 3) { addrLabel.firstChild.nodeValue = "Sensor "; }
    addrLabel.title = "The sensor number for commands such as Identify or Read";
    var bar = sec.querySelector(".adv-cmds"), pick = el("div", { "class": "row adv-cmdpick" }), btns = el("div", { "class": "row adv-cmdbtns" });
    pick.appendChild(bar.querySelector("label[for=advCmd]")); pick.appendChild($("advCmd")); pick.appendChild(addrLabel);
    $("advCmdEdit").textContent = "Edit first";
    [$("advCmdSend"), $("advCmdEdit"), $("advCmdRemove")].forEach(function (b) { btns.appendChild(b); });
    bar.remove();
    // Type a command: the reply wait gets a visible label; saving the box goes under it.
    var wait = el("label", { "class": "adv-wait", title: "How long to wait for the reply, in seconds (blank = automatic)" }, "Wait (s) ");
    $("consoleTimeout").removeAttribute("placeholder");
    $("consoleSend").before(wait); wait.appendChild($("consoleTimeout"));
    $("cmdSaveCustom").textContent = "Add to the Command list";
    var save = el("div", { "class": "row adv-small" }); save.appendChild($("cmdSaveCustom"));
    // Log: Clear and Copy beside the heading.
    var lh = el("div", { "class": "adv-loghead" }), lt = head("Log"), la = el("div", { "class": "row adv-small" });
    la.appendChild($("clearLog")); la.appendChild($("copyLog"));
    lh.appendChild(lt); lh.appendChild(la);
    [head("Common commands"), pick, btns, head("Type a command"), typed, save, lh].reverse().forEach(function (e) { h2.after(e); });
    sec.appendChild($("log"));
    [oldAddrRow, bottom].forEach(function (r) { if (r && !r.querySelector("input, button, select")) { r.remove(); } });
  })();

  // ---- Start up ----
  show("start");
  updatePill();
})();
