"use strict";
/**
 * Adds the Tapd website update to server.js: hotel dashboard, guest portal, and endpoint lockdown.
 * Run from the tapd-backend folder:  node patch-server.js
 * Safe to run more than once. It also upgrades the earlier one-line dashboard patch.
 */
const fs = require("fs");
const file = "server.js";
if (!fs.existsSync(file)) {
  console.log("Run this from the tapd-backend folder (the one with server.js).");
  process.exit(1);
}
let src = fs.readFileSync(file, "utf8");
const MARK = "// tapd-web v2";
if (src.includes(MARK)) {
  console.log("server.js is already up to date. Nothing to change.");
  process.exit(0);
}

// Remove the earlier one-line dashboard patch if it's there
src = src.replace(/\/\/ ── Hotel admin dashboard \(added by the Tapd dashboard update\)[^\n]*\n[^\n]*require\("\.\/admin"\)[^\n]*\n\n?/, "");

const block =
  `${MARK} ── Hotel dashboard, guest portal, and endpoint lockdown (added by the Tapd website update)\n` +
  "{\n" +
  "  const tapdDeps = { db, dbRun, dbGet, dbAll, generateRawToken, hashToken, config: { SERVER, SECURITY } };\n" +
  '  const tapdGuest = require("./guest")(app, tapdDeps);\n' +
  '  const tapdAdmin = require("./admin")(app, { ...tapdDeps, linkReservation: tapdGuest.linkReservation });\n' +
  '  require("./guard")(app, tapdDeps, tapdAdmin);\n' +
  "}\n\n";

let out = null;
const after = /^const wrap = [^\n]*\n/m.exec(src);
if (after) {
  const at = after.index + after[0].length;
  out = src.slice(0, at) + "\n" + block + src.slice(at);
} else {
  const before = /^app\.post\(`\$\{SERVER\.apiPrefix\}\/hotels`/m.exec(src);
  if (before) out = src.slice(0, before.index) + block + src.slice(before.index);
}
if (!out) {
  console.log("Couldn't find the right spot in server.js. Add this above your first route:\n\n" + block);
  process.exit(1);
}
fs.writeFileSync(file + ".bak", fs.readFileSync(file));
fs.writeFileSync(file, out);
console.log("Done. A backup was saved as server.js.bak");
