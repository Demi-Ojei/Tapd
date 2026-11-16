"use strict";
/**
 * TAPD — Admin account tools (run from the tapd-backend folder)
 *
 *   node admin-tools.js pending                     list requests waiting for approval
 *   node admin-tools.js approve <email> [hotel_id]  approve (creates a new hotel unless you give an id)
 *   node admin-tools.js deny <email>
 *   node admin-tools.js list                        all admin accounts
 *   node admin-tools.js create-hotel "Name"         make a hotel (with starter roles) and print its API key
 *   node admin-tools.js hotel-key <hotel_id>        print a hotel's API key (for booking-system connections)
 *
 * Start server.js once before using this so the main tables exist.
 */
const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const { BRAND } = require("./config");
const admin = require("./admin");

const db = new sqlite3.Database(path.join(__dirname, `${BRAND.slug}.db`));
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res({ lastID: this.lastID }); }));
const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

async function main() {
  await new Promise((r) => admin.migrate(db, r));
  const [cmd, email, hotelArg] = process.argv.slice(2);
  const em = (email || "").trim().toLowerCase();

  if (cmd === "pending" || cmd === "list") {
    const rows = await all(
      `SELECT a.id, a.name, a.email, a.hotel_name, a.job_role, a.status, a.hotel_id, a.created_at FROM AdminUsers a
       ${cmd === "pending" ? "WHERE a.status = 'pending'" : ""} ORDER BY a.id`);
    if (!rows.length) return console.log(cmd === "pending" ? "No requests waiting." : "No admin accounts yet.");
    rows.forEach((r) => console.log(`${r.status.padEnd(8)} ${r.email}  |  ${r.name}, ${r.job_role}  |  ${r.hotel_name}${r.hotel_id ? `  (hotel ${r.hotel_id})` : ""}`));
    return;
  }

  if (cmd === "approve" || cmd === "deny") {
    const row = await get("SELECT * FROM AdminUsers WHERE email = ?", [em]);
    if (!row) return console.log(`No request found for ${em}.`);
    if (cmd === "deny") {
      await run("UPDATE AdminUsers SET status = 'denied' WHERE id = ?", [row.id]);
      await run("DELETE FROM AdminSessions WHERE admin_id = ?", [row.id]);
      return console.log(`Denied ${em}.`);
    }
    let hotelId = hotelArg ? parseInt(hotelArg, 10) : null;
    if (hotelId) {
      if (!(await get("SELECT id FROM Hotels WHERE id = ?", [hotelId]))) return console.log(`Hotel ${hotelId} doesn't exist.`);
    } else {
      const apiKey = require("crypto").randomBytes(24).toString("base64url");
      hotelId = (await run("INSERT INTO Hotels (name, api_key) VALUES (?, ?)", [row.hotel_name || "New Hotel", apiKey])).lastID;
      for (const r of admin.DEFAULT_ROLES) {
        await run("INSERT OR IGNORE INTO HotelRoles (hotel_id, name, key_days) VALUES (?, ?, ?)", [hotelId, r.name, r.key_days]);
      }
      console.log(`Created hotel "${row.hotel_name}" (id ${hotelId}) with starter roles.`);
    }
    await run("UPDATE AdminUsers SET status = 'approved', hotel_id = ? WHERE id = ?", [hotelId, row.id]);
    return console.log(`Approved ${em} for hotel ${hotelId}. They can sign in now.`);
  }

  if (cmd === "create-hotel") {
    const name = (process.argv[3] || "").trim();
    if (name.length < 2) return console.log('Usage: node admin-tools.js create-hotel "Hotel Name"');
    const apiKey = require("crypto").randomBytes(24).toString("base64url");
    const id = (await run("INSERT INTO Hotels (name, api_key) VALUES (?, ?)", [name, apiKey])).lastID;
    for (const r of admin.DEFAULT_ROLES) await run("INSERT OR IGNORE INTO HotelRoles (hotel_id, name, key_days) VALUES (?, ?, ?)", [id, r.name, r.key_days]);
    return console.log(`Created hotel ${id}: ${name}\nAPI key (keep it private): ${apiKey}`);
  }
  if (cmd === "hotel-key") {
    const h = await get("SELECT id, name, api_key FROM Hotels WHERE id = ?", [parseInt(process.argv[3], 10)]);
    return console.log(h ? `${h.name} (hotel ${h.id})\nAPI key (keep it private): ${h.api_key}` : "No hotel with that id.");
  }

  console.log('Usage: node admin-tools.js pending | list | approve <email> [hotel_id] | deny <email> | create-hotel "Name" | hotel-key <id>');
}

main().catch((e) => console.error("Error:", e.message)).finally(() => db.close());
