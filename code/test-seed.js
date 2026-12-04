// Tests start from a browser that has already learned the Solyx 14 (the app itself ships with no sensor types,
// decided 2026-12-04). The layout is the bench-verified one, padding included, so existing expectations hold.
var m = require("./src/core.js").EXAMPLE_MODELS.solyx14;
module.exports = JSON.stringify({ solyx14: { label: m.label, idModel: m.idModel, vendor: "METER", ttt: m.ttt, prefix: m.prefix, fields: m.fields, sample: m.sample } });
