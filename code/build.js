var fs = require("fs");
var read = function (p) { return fs.readFileSync(__dirname + "/src/" + p, "utf8"); };
var html = read("page.html");
html = html.replace("/*FORMATTER*/", function () { return read("formatter-master.js"); });
html = html.replace("/*CORE*/", function () { return read("core.js"); });
html = html.replace("/*UI*/", function () { return read("ui.js"); });
fs.writeFileSync(__dirname + "/sdi12-node-setup-poc.html", html);
console.log("built", html.length, "bytes");

// ---- lite version ----
var lite = read("page-lite.html");
lite = lite.replace("/*FORMATTER*/", function () { return read("formatter-master.js"); });
lite = lite.replace("/*CORE*/", function () { return read("core.js"); });
lite = lite.replace("/*UI*/", function () { return read("ui-lite.js").replace("/*BLE*/", function () { return read("ble.js"); }); });
fs.writeFileSync(__dirname + "/sdi12-node-setup-lite.html", lite);
console.log("built lite", lite.length, "bytes");

// ---- v3 ----
var v3 = read("page-v3.html");
v3 = v3.replace("/*FORMATTER*/", function () { return read("formatter-master.js"); });
v3 = v3.replace("/*CORE*/", function () { return read("core.js"); });
v3 = v3.replace("/*UI*/", function () { return read("ui-v3.js").replace("/*BLE*/", function () { return read("ble.js"); }); });
fs.writeFileSync(__dirname + "/sdi12-node-setup-v3.html", v3);
console.log("built v3", v3.length, "bytes");
