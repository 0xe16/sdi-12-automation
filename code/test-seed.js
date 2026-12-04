// Tests start from a browser that has already learned the Solyx 14 (the app itself ships with no sensor types,
// decided 2026-12-04). The layout is the bench-verified one, padding included, so existing expectations hold.
module.exports = JSON.stringify(require("./src/core.js").legacyModels({ sensors: [{ model: "solyx14" }] }));
