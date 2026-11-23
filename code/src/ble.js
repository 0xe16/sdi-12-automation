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

