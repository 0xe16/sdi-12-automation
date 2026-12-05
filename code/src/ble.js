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
    this.wq = Promise.resolve();   // writes run one at a time (Chrome refuses overlapping GATT operations)
  }
  BleTransport.prototype.connect = async function () {
    var self = this;
    var prefix = (this.getOpts().namePrefix || "").trim();
    var req = prefix ? { filters: [{ namePrefix: prefix }], optionalServices: [BLE_SERVICE] } : { acceptAllDevices: true, optionalServices: [BLE_SERVICE] };
    this.device = await navigator.bluetooth.requestDevice(req);
    logLine("i", "Bluetooth device chosen: " + (this.device.name || "(no name)"));
    // Chrome hands back the same device object when the same node is chosen again: drop the previous session's listeners.
    this._claim();
    this._onGatt = function () { logLine("i", "Bluetooth connection closed."); if (self.onDisconnect) { self.onDisconnect(); } };
    this.device.addEventListener("gattserverdisconnected", this._onGatt);
    await this._openGattRetry();
  };
  BleTransport.prototype._openGatt = async function () {
    var self = this;
    var server = await this.device.gatt.connect();
    var svc = await server.getPrimaryService(BLE_SERVICE);
    this.ch = await svc.getCharacteristic(BLE_CHAR);
    await this.ch.startNotifications();
    if (this._onValue && this._valueCh) { this._valueCh.removeEventListener("characteristicvaluechanged", this._onValue); }
    this._onValue = function (e) { self._feed(self.dec.decode(e.target.value)); };
    this._valueCh = this.ch;
    this.ch.addEventListener("characteristicvaluechanged", this._onValue);
    this.buf = ""; this.wq = Promise.resolve();
  };
  // Reconnect to the node chosen before, without the browser's Bluetooth list (its button turns Bluetooth back on).
  BleTransport.prototype.reconnect = async function () {
    if (!this.device) { throw new Error("No node was chosen before."); }
    this._claim();
    if (!this._onGatt) {
      var self = this;
      this._onGatt = function () { logLine("i", "Bluetooth connection closed."); if (self.onDisconnect) { self.onDisconnect(); } };
      this.device.addEventListener("gattserverdisconnected", this._onGatt);
    }
    logLine("i", "Reconnecting to " + (this.device.name || "the node") + " (no Bluetooth list)...");
    await this._openGattRetry();
  };
  // Bench 2026-12-02: an older transport left listening on the same node fed every line twice (and logged every
  // drop twice). Only one transport listens at a time.
  BleTransport.prototype._detach = function () {
    if (this.device && this._onGatt) { this.device.removeEventListener("gattserverdisconnected", this._onGatt); }
    if (this._valueCh && this._onValue) { this._valueCh.removeEventListener("characteristicvaluechanged", this._onValue); }
    this._onGatt = null; this._onValue = null; this._valueCh = null;
  };
  BleTransport.prototype._claim = function () {
    if (BleTransport.current && BleTransport.current !== this) { BleTransport.current._detach(); }
    BleTransport.current = this;
  };
  // Right after the node's button is pressed its Bluetooth restarts, and the first connection attempt can fail
  // (bench 2026-12-02: "GATT Server is disconnected" 2 s after choosing the node). Try a few times.
  BleTransport.prototype._openGattRetry = async function () {
    for (var k = 0; ; k++) {
      try { return await this._openGatt(); }
      catch (e) {
        if (k >= 2 || !/GATT Server is disconnected|Connection attempt failed|Cannot retrieve services|NetworkError/i.test(e.message)) { throw e; }
        logLine("i", "Bluetooth connection failed (" + e.message + "); trying again in 3 s...");
        await new Promise(function (r) { setTimeout(r, window.__testRetryMs || 3000); });   // tests shorten it
      }
    }
  };
  BleTransport.prototype.disconnect = async function () {
    if (this.device && this.device.gatt.connected) { this.device.gatt.disconnect(); }
  };
  // Writes are queued so they never overlap. A chunk the node never acknowledges within 5 s means the link is
  // dead (seen on the bench as "GATT operation already in progress" on the next command): drop it so the app shows
  // the Reconnect message instead of waiting on a half-open link.
  BleTransport.prototype.write = function (text) {
    var self = this;
    var run = function () { return self._write(text); };
    var p = this.wq.then(run, run);
    this.wq = p.catch(function () {});
    return p;
  };
  BleTransport.prototype._write = async function (text) {
    if (!this.device || !this.device.gatt.connected) { throw new Error("Not connected: Bluetooth is disconnected."); }
    var o = this.getOpts(), self = this;
    var data = this.enc.encode(text);
    for (var i = 0; i < data.length; i += o.chunk) {
      var part = data.slice(i, i + o.chunk);
      var p = this.ch.properties, op;
      if (p.write && this.ch.writeValueWithResponse) { op = this.ch.writeValueWithResponse(part); }
      else if (p.writeWithoutResponse) { op = this.ch.writeValueWithoutResponse(part); }
      else { op = this.ch.writeValue(part); }
      var timer;
      try {
        await Promise.race([op, new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error("Not connected: the node stopped acknowledging Bluetooth writes.")); }, 5000); })]);
      } catch (e) {
        if (/stopped acknowledging/.test(e.message)) { logLine("!", e.message); try { self.device.gatt.disconnect(); } catch (x) { /* already gone */ } }
        throw e;
      } finally { clearTimeout(timer); }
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

