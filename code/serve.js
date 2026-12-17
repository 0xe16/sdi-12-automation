// Run the tool locally exactly as GitHub Pages would serve it, with no GitHub needed.
//   node serve.js          builds, then serves code/dist/ on the first usable port from the list below
//   node serve.js 9000     same, on that port only
// Web Bluetooth and the offline service worker both work on localhost (no HTTPS needed).
// Only this computer can open it (it listens on 127.0.0.1). Stop with Ctrl+C.
// Windows often reserves some ports (e.g. 8080 for Hyper-V/WSL) and refuses them with EACCES; in-use ports give
// EADDRINUSE. Either way the next port in the list is tried. The list is fixed so the same computer gets the same
// address each time: the offline copy belongs to one address (localhost:8080 and localhost:5173 keep separate copies).
var http = require("http"), fs = require("fs"), path = require("path");

require("./build.js");   // always serve a fresh build

var root = path.join(__dirname, "dist");
var asked = parseInt(process.argv[2], 10);
var ports = asked ? [asked] : [8080, 5173, 3000, 8000, 9000, 4321];
var types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

function handler(req, res) {
  var name;
  try { name = decodeURIComponent(req.url.split("?")[0]); } catch (e) { res.writeHead(400); res.end("Bad request"); return; }
  if (name === "/") { name = "/index.html"; }
  var file = path.join(root, path.normalize(name));
  if (file.indexOf(root + path.sep) !== 0) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404); res.end("Not found"); return; }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}

function tryPort(i) {
  var port = ports[i];
  var server = http.createServer(handler);
  server.once("error", function (e) {
    var why = e.code === "EACCES" ? "not allowed (reserved by Windows or needs admin)" : e.code === "EADDRINUSE" ? "already in use" : e.message;
    if (i + 1 < ports.length) {
      console.log("Port " + port + " is " + why + "; trying " + ports[i + 1] + "...");
      tryPort(i + 1);
    } else {
      console.log("\nCould not start: port " + port + " is " + why + ".");
      console.log("Try another port, e.g.  node serve.js 5500");
      process.exit(1);
    }
  });
  server.listen(port, "127.0.0.1", function () {
    console.log("\nOpen http://localhost:" + port + "/ in Chrome or Edge. Stop with Ctrl+C.");
    if (!asked && port !== ports[0]) { console.log("(Use this same address each time: the offline copy belongs to it.)"); }
  });
}
tryPort(0);
