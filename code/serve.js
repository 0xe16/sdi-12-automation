// Run the tool locally exactly as GitHub Pages would serve it, with no GitHub needed.
//   node serve.js          builds, then serves code/dist/ at http://localhost:8080/
//   node serve.js 9000     same, on another port
// Web Bluetooth and the offline service worker both work on localhost (no HTTPS needed).
// Only this computer can open it (it listens on 127.0.0.1). Stop with Ctrl+C.
var http = require("http"), fs = require("fs"), path = require("path");

require("./build.js");   // always serve a fresh build

var root = path.join(__dirname, "dist");
var port = parseInt(process.argv[2], 10) || 8080;
var types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

http.createServer(function (req, res) {
  var name = decodeURIComponent(req.url.split("?")[0]);
  if (name === "/") { name = "/index.html"; }
  var file = path.join(root, path.normalize(name));
  if (file.indexOf(root + path.sep) !== 0) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404); res.end("Not found"); return; }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}).listen(port, "127.0.0.1", function () {
  console.log("\nOpen http://localhost:" + port + "/ in Chrome or Edge. Stop with Ctrl+C.");
});
