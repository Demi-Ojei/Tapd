"use strict";
/**
 * TAPD — Resets the demo guest so the portal always opens with exactly two cards:
 *   1. a key that is READY to use (room 107), and
 *   2. a verified, approved stay that is LOCKED with a countdown to check-in (room 109, about 3 hours away).
 *
 *   node refresh-demo.js              set it up (run this right before a demo)
 *   node refresh-demo.js --hours 1    make the countdown 1 hour instead of 3
 *
 * Needs seed-demo.js run once before. Only touches the demo guest (demo-guest@tapd.test).
 * Verified guests are approved automatically, so no hotel approval is needed.
 */
const path = require("path");
const sqlite3 = require("sqlite3").verbose();

const DB_FILE = process.env.TAPD_DB || path.join(__dirname, `${require("./config").BRAND.slug}.db`);
const db = new sqlite3.Database(DB_FILE);
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res({ changes: this.changes }); }));
const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const EMAIL = "demo-guest@tapd.test";
const LIVE_ROOM = "107";
const WAIT_ROOM = "109";

async function stayFor(room) {
  return get(
    `SELECT r.id AS rid, gs.id AS gsid FROM Reservations r
     JOIN Rooms rm ON rm.id = r.room_id
     LEFT JOIN GuestStays gs ON gs.reservation_id = r.id
     WHERE lower(r.guest_email) = ? AND rm.room_number = ? ORDER BY r.id DESC LIMIT 1`, [EMAIL, room]);
}

async function main() {
  const hIdx = process.argv.indexOf("--hours");
  const hours = hIdx > -1 ? Math.max(0.05, parseFloat(process.argv[hIdx + 1]) || 3) : 3;
  const guest = await get("SELECT id FROM GuestUsers WHERE email = ?", [EMAIL]);
  if (!guest) return console.log("Demo guest not found. Run  node seed-demo.js  first.");

  const now = new Date();
  const live = await stayFor(LIVE_ROOM);
  const wait = await stayFor(WAIT_ROOM);
  if (!live || !wait) return console.log(`Couldn't find the demo stays for rooms ${LIVE_ROOM} and ${WAIT_ROOM}. Run  node seed-demo.js  first.`);

  // 1. Ready key: started yesterday, ends in 2 days, approved
  await run("UPDATE Reservations SET check_in = ?, check_in_time = '00:00', check_out = ?, check_out_time = '11:00', status = 'confirmed' WHERE id = ?",
    [ymd(addDays(now, -1)), ymd(addDays(now, 2)), live.rid]);
  await run("UPDATE GuestStays SET approval = 'approved', decided_by = 'Demo Admin', decided_at = ? WHERE reservation_id = ?", [new Date().toISOString(), live.rid]);

  // 2. Approved but locked, check-in a few hours from now (so the countdown runs)
  const start = new Date(now.getTime() + hours * 3600 * 1000);
  await run("UPDATE Reservations SET check_in = ?, check_in_time = ?, check_out = ?, check_out_time = '11:00', status = 'confirmed' WHERE id = ?",
    [ymd(start), hm(start), ymd(addDays(start, 2)), wait.rid]);
  await run("UPDATE GuestStays SET approval = 'approved', decided_by = 'Auto (ID verified)', decided_at = ? WHERE reservation_id = ?", [new Date().toISOString(), wait.rid]);

  // 3. Any other demo-guest stays disappear from the portal
  const others = await all(
    "SELECT r.id AS rid FROM Reservations r WHERE lower(r.guest_email) = ? AND r.id NOT IN (?, ?)", [EMAIL, live.rid, wait.rid]);
  for (const o of others) {
    await run("DELETE FROM GuestStays WHERE reservation_id = ?", [o.rid]);
    await run("UPDATE Reservations SET status = 'cancelled' WHERE id = ?", [o.rid]);
  }

  // 4. Fresh door keys (old ones would carry old expiry dates)
  await run("DELETE FROM ActiveTokens WHERE reservation_id IN (?, ?)", [live.rid, wait.rid]);

  console.log("Demo guest is ready:");
  console.log(`  Room ${LIVE_ROOM}: key ready to use (approved)`);
  console.log(`  Room ${WAIT_ROOM}: locked until check-in ${ymd(start)} ${hm(start)} (countdown about ${hours} hour${hours === 1 ? "" : "s"})`);
  console.log("Reload the guest portal at http://localhost:3000/guest . The second card unlocks by itself when the countdown ends.");
}

main().catch((e) => console.error("Error:", e.message)).finally(() => db.close());
