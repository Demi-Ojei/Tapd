"use strict";
/**
 * TAPD — Demo data for the hotel dashboard
 *
 *   node seed-demo.js                  add demo rooms, roles, staff, stays, past activity, a demo admin login
 *                                      and demo guest accounts (one card live, one locked until later, one waiting for approval)
 *   node seed-demo.js --reset-password new password for the demo admin
 *
 * Run it after starting server.js once. Safe to run again: it skips what exists.
 * It writes demo-tokens.json (used by simulate-activity.js). Keep that file out of GitHub.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const { BRAND, SECURITY } = require("./config");
const admin = require("./admin");
const guestMod = require("./guest");
const C = require("./common");

const db = new sqlite3.Database(path.join(__dirname, `${BRAND.slug}.db`));
db.run("PRAGMA foreign_keys = ON");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res({ lastID: this.lastID }); }));
const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

const rawToken = () => crypto.randomBytes(SECURITY.tokenBytes).toString("base64url");
const hash = (t) => crypto.createHash(SECURITY.hashAlgorithm).update(t, "utf8").digest("hex");
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

const GUESTS = ["Amelia Carter", "Noah Brooks", "Sofia Ramirez", "Liam Foster", "Ava Nguyen", "Ethan Walker", "Mia Patel", "Lucas Bennett", "Isabella Reed", "Owen Hughes", "Chloe Simmons", "Jack Morales"];

async function main() {
  await new Promise((r) => admin.migrate(db, r));
  await new Promise((r) => guestMod.migrate(db, r));
  let hotel = await get("SELECT id, name FROM Hotels ORDER BY id LIMIT 1");
  if (!hotel) {
    const id = (await run("INSERT INTO Hotels (name, city, country, api_key) VALUES (?, ?, ?, ?)", ["Grand Plaza", "San Antonio", "US", crypto.randomBytes(24).toString("base64url")])).lastID;
    hotel = { id, name: "Grand Plaza" };
  }
  const H = hotel.id;

  // Rooms: floors 1 to 3
  const roomNumbers = [];
  for (const [floor, count] of [[1, 9], [2, 6], [3, 4]]) for (let i = 1; i <= count; i++) roomNumbers.push([`${floor}${pad(i)}`, floor]);
  for (const [num, floor] of roomNumbers) await run("INSERT OR IGNORE INTO Rooms (hotel_id, room_number, floor, room_type) VALUES (?, ?, ?, 'Standard')", [H, num, floor]);
  const rooms = await all("SELECT id, room_number, floor FROM Rooms WHERE hotel_id = ? ORDER BY room_number", [H]);
  const byNum = Object.fromEntries(rooms.map((r) => [r.room_number, r]));

  // Roles and staff
  for (const r of admin.DEFAULT_ROLES) await run("INSERT OR IGNORE INTO HotelRoles (hotel_id, name, key_days) VALUES (?, ?, ?)", [H, r.name, r.key_days]);
  const roleId = async (n) => (await get("SELECT id FROM HotelRoles WHERE hotel_id = ? AND name = ?", [H, n])).id;
  const tokens = { guests: [], staff: [] };
  const staffPlan = [["Maria Lopez", "Housekeeping", [1, 2]], ["Devon Carter", "Maintenance", null], ["Priya Nair", "Front Desk", null], ["Sam Ortiz", "Manager", null]];
  for (const [name, role, floors] of staffPlan) {
    if (await get("SELECT id FROM DashStaff WHERE hotel_id = ? AND name = ? AND is_active = 1", [H, name])) continue;
    const sid = (await run("INSERT INTO DashStaff (hotel_id, role_id, name) VALUES (?, ?, ?)", [H, await roleId(role), name])).lastID;
    const raw = rawToken();
    const mk = await run("INSERT INTO MasterKeys (hotel_id, staff_id, label, token_hash, floors_allowed, expires_at) VALUES (?, NULL, ?, ?, ?, ?)",
      [H, `${name} (${role})`, hash(raw), floors ? JSON.stringify(floors) : null, new Date(Date.now() + 30 * 86400000).toISOString()]);
    await run("INSERT INTO DashStaffKeys (staff_id, master_key_id, token_hash) VALUES (?, ?, ?)", [sid, mk.lastID, hash(raw)]);
    tokens.staff.push({ name, role, floors, token: raw });
  }

  // Stays: some in house (two leaving today), two arriving today, some later, some past
  async function busy(roomId) {
    return get("SELECT id FROM Reservations WHERE room_id = ? AND status IN ('confirmed','checked_in')", [roomId]);
  }
  const plan = [
    ["101", -2, 1, "checked_in"], ["102", -1, 2, "checked_in"], ["103", -3, 0, "checked_in"], ["201", -1, 0, "checked_in"],
    ["202", -2, 3, "checked_in"], ["203", -1, 2, "checked_in"], ["301", -1, 4, "checked_in"],
    ["104", 0, 2, "confirmed"], ["204", 0, 3, "confirmed"], ["205", 2, 5, "confirmed"], ["302", 3, 6, "confirmed"],
  ];
  let g = 0;
  for (const [num, inOff, outOff, status] of plan) {
    const room = byNum[num];
    if (!room || (await busy(room.id))) continue;
    const guest = GUESTS[g++ % GUESTS.length];
    const r = await run(
      `INSERT INTO Reservations (hotel_id, room_id, guest_name, guest_email, check_in, check_out, status, pms_source, check_in_time, check_out_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'demo', '15:00', '11:00')`, [H, room.id, guest, null, addDays(inOff), addDays(outOff), status]);
    if (status === "checked_in") {
      const raw = rawToken();
      const expires = new Date(`${addDays(outOff)}T11:00:00`);
      if (expires < new Date()) expires.setDate(expires.getDate() + 1);
      await run("INSERT INTO ActiveTokens (room_id, reservation_id, room_number, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)", [room.id, r.lastID, num, hash(raw), expires.toISOString()]);
      tokens.guests.push({ room: num, guest, token: raw, reservation_id: r.lastID });
    }
  }
  for (const [num, inOff, outOff] of [["105", -6, -4], ["106", -5, -3], ["206", -4, -2]]) {
    const room = byNum[num];
    if (!room) continue;
    if (await get("SELECT id FROM Reservations WHERE room_id = ? AND status = 'checked_out' AND check_in = ?", [room.id, addDays(inOff)])) continue;
    await run(`INSERT INTO Reservations (hotel_id, room_id, guest_name, check_in, check_out, status, pms_source, check_in_time, check_out_time)
      VALUES (?, ?, ?, ?, ?, 'checked_out', 'demo', '15:00', '11:00')`, [H, room.id, GUESTS[g++ % GUESTS.length], addDays(inOff), addDays(outOff)]);
  }

  // A little past activity so the feed isn't empty (back-dated)
  const seenEvents = await get("SELECT COUNT(*) AS n FROM AuditLog WHERE hotel_id = ? AND details LIKE '%\"demo\":true%'", [H]);
  if (!seenEvents.n && tokens.guests.length) {
    let t = 240;
    for (let i = 0; i < 22; i++) {
      t -= 3 + Math.floor(Math.random() * 10);
      const gst = tokens.guests[Math.floor(Math.random() * tokens.guests.length)];
      await run(`INSERT INTO AuditLog (event_type, token_hash, room_number, hotel_id, reservation_id, details, created_at) VALUES ('verify_granted', ?, ?, ?, ?, ?, ?)`,
        [hash(gst.token), gst.room, H, gst.reservation_id, JSON.stringify({ key_type: "guest", demo: true }), ago(Math.max(t, 1))]);
    }
  }

  // Demo admin login
  const email = "demo-admin@tapd.test";
  const existing = await get("SELECT id FROM AdminUsers WHERE email = ?", [email]);
  let password = null;
  if (!existing || process.argv.includes("--reset-password")) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    password = Array.from(crypto.randomBytes(12), (b) => chars[b % chars.length]).join("") + "!7";
    const ph = await admin.hashPassword(password);
    if (existing) await run("UPDATE AdminUsers SET password_hash = ?, status = 'approved', hotel_id = ? WHERE id = ?", [ph, H, existing.id]);
    else await run("INSERT INTO AdminUsers (hotel_id, name, email, password_hash, hotel_name, job_role, status) VALUES (?, 'Demo Admin', ?, ?, ?, 'General Manager', 'approved')", [H, email, ph, hotel.name]);
  }


  // Demo guest account with three stays: live card, locked until later, and waiting for hotel approval
  const gEmail = "demo-guest@tapd.test";
  const gExisting = await get("SELECT id FROM GuestUsers WHERE email = ?", [gEmail]);
  let gPassword = null;
  if (!gExisting || process.argv.includes("--reset-password")) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    gPassword = Array.from(crypto.randomBytes(10), (b) => chars[b % chars.length]).join("") + "!7";
    const gh = await C.hashPassword(gPassword);
    if (gExisting) await run("UPDATE GuestUsers SET password_hash = ? WHERE id = ?", [gh, gExisting.id]);
    else await run("INSERT INTO GuestUsers (name, username, email, password_hash, age_group, id_status) VALUES ('Demo Guest', 'demo_guest', ?, ?, 'adult', 'demo_id')", [gEmail, gh]);
  }
  const demoGuest = await get("SELECT id FROM GuestUsers WHERE email = ?", [gEmail]);
  for (const [num, inOff, outOff, approval, wrapId] of [["107", -1, 2, "approved", "midnight"], ["108", 2, 4, "approved", "sage"], ["109", 1, 3, "approved", "midnight"]]) {
    const room = byNum[num];
    if (!room || (await busy(room.id))) continue;
    const r = await run(
      `INSERT INTO Reservations (hotel_id, room_id, guest_name, guest_email, check_in, check_out, status, pms_source, check_in_time, check_out_time)
       VALUES (?, ?, 'Demo Guest', ?, ?, ?, 'confirmed', 'demo', '00:00', '11:00')`, [H, room.id, gEmail, addDays(inOff), addDays(outOff)]);
    await run("INSERT OR IGNORE INTO GuestStays (reservation_id, guest_id, approval, decided_by, decided_at, wrap) VALUES (?, ?, ?, ?, ?, ?)",
      [r.lastID, demoGuest.id, approval, approval === "approved" ? "Demo Admin" : null, approval === "approved" ? new Date().toISOString() : null, wrapId]);
  }

  // Keep tokens for the simulator (merge with any saved earlier)
  const file = path.join(__dirname, "demo-tokens.json");
  let saved = { guests: [], staff: [] };
  try { saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  saved.guests = [...saved.guests.filter((x) => !tokens.guests.some((n) => n.room === x.room)), ...tokens.guests];
  saved.staff = [...saved.staff.filter((x) => !tokens.staff.some((n) => n.name === x.name)), ...tokens.staff];
  fs.writeFileSync(file, JSON.stringify(saved, null, 2), { mode: 0o600 });

  console.log(`\nDemo data ready for "${hotel.name}" (hotel ${H}): ${rooms.length} rooms.`);
  if (password) {
    console.log("\nDashboard login (shown once, copy it now):");
    console.log(`  Email:    ${email}`);
    console.log(`  Password: ${password}`);
  } else console.log(`\nDemo admin already exists (${email}). Use --reset-password if you forgot the password.`);
  if (gPassword) {
    console.log("\nGuest portal login (shown once, copy it now):");
    console.log(`  Email:    ${gEmail}`);
    console.log(`  Password: ${gPassword}`);
  } else console.log(`Demo guest already exists (${gEmail}). Use --reset-password if you forgot the password.`);
  console.log("\nHotel dashboard:  http://localhost:3000/admin");
  console.log("Guest portal:     http://localhost:3000/guest");
  console.log("Live door activity: node simulate-activity.js\n");
}

main().catch((e) => console.error("Error:", e.message)).finally(() => db.close());
