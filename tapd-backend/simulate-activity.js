"use strict";
/**
 * TAPD — Simulates guests and staff tapping doors so you can watch the dashboard update live.
 *
 *   node simulate-activity.js            a door event every 2 to 6 seconds
 *   node simulate-activity.js --fast     every 1 to 2 seconds
 *
 * Needs server.js running and seed-demo.js run once. Stop with Ctrl + C.
 * This calls the real /tokens/verify endpoint, the same one a door lock would.
 */
const fs = require("fs");
const path = require("path");
const { SERVER } = require("./config");

const BASE = process.env.TAPD_URL || `http://localhost:${SERVER.port}`;
let data;
try {
  data = JSON.parse(fs.readFileSync(path.join(__dirname, "demo-tokens.json"), "utf8"));
} catch {
  console.log("Run  node seed-demo.js  first.");
  process.exit(1);
}
const fast = process.argv.includes("--fast");
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = [...new Set(data.guests.map((g) => g.room))];

async function verify(token, room) {
  const res = await fetch(`${BASE}${SERVER.apiPrefix}/tokens/verify`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, room_number: room }),
  });
  return res.json();
}

async function once() {
  const roll = Math.random();
  if (roll < 0.62 && data.guests.length) {
    const g = pick(data.guests);
    const r = await verify(g.token, g.room);
    console.log(`${r.granted ? "OPEN  " : "DENIED"} guest ${g.guest} at ${g.room}`);
  } else if (roll < 0.82 && data.staff.length) {
    const s = pick(data.staff);
    const room = pick(rooms);
    const r = await verify(s.token, room);
    console.log(`${r.granted ? "OPEN  " : "DENIED"} staff ${s.name} at ${room}${r.reason ? " (" + r.reason + ")" : ""}`);
  } else if (roll < 0.92 && data.guests.length > 1) {
    const g = pick(data.guests);
    const room = pick(rooms.filter((x) => x !== g.room));
    const r = await verify(g.token, room);
    console.log(`DENIED guest ${g.guest} tried ${room} (wrong room)${r.granted ? " ???" : ""}`);
  } else {
    await verify("not-a-real-key-" + Math.random().toString(36).slice(2), pick(rooms));
    console.log("DENIED unknown key");
  }
}

(async () => {
  console.log(`Simulating door activity against ${BASE}  (Ctrl + C to stop)`);
  for (;;) {
    try { await once(); } catch (e) { console.log("Can't reach the server:", e.message); }
    await wait(fast ? 1000 + Math.random() * 1000 : 2000 + Math.random() * 4000);
  }
})();
