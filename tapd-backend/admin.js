"use strict";

/**
 * TAPD — Hotel admin dashboard API
 * File: admin.js  (mounted from server.js with one line)
 *
 * What this adds:
 *  - Admin accounts (request access, approved by Tapd) and sessions
 *  - Everything for the dashboard: rooms + live status, stays, door activity,
 *    custom staff roles, staff, and keys
 *  - A live stream (Server-Sent Events) of door activity
 *
 * Security: scrypt password hashing, hashed session tokens, per-hotel scoping on
 * every query, strict CORS allow-list, login rate limiting, parameterised SQL.
 * Raw keys are shown once and only the hash is stored (same as the rest of Tapd).
 */

const crypto = require("crypto");
const path = require("path");
const util = require("util");
const express = require("express");

const scrypt = util.promisify(crypto.scrypt);

// ── Migrations (safe to run many times) ───────────────────────────────────────
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS AdminUsers (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    hotel_id      INTEGER REFERENCES Hotels(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    hotel_name    TEXT,
    job_role      TEXT,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS AdminSessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id   INTEGER NOT NULL REFERENCES AdminUsers(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS HotelRoles (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    hotel_id     INTEGER NOT NULL REFERENCES Hotels(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    scope_floors TEXT,
    key_days     INTEGER NOT NULL DEFAULT 30,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(hotel_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS DashStaff (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    hotel_id   INTEGER NOT NULL REFERENCES Hotels(id) ON DELETE CASCADE,
    role_id    INTEGER REFERENCES HotelRoles(id) ON DELETE SET NULL,
    name       TEXT NOT NULL,
    email      TEXT,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS DashStaffKeys (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_id      INTEGER NOT NULL REFERENCES DashStaff(id) ON DELETE CASCADE,
    master_key_id INTEGER NOT NULL REFERENCES MasterKeys(id) ON DELETE CASCADE,
    token_hash    TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
];

const DEFAULT_ROLES = [
  { name: "Housekeeping", key_days: 30 },
  { name: "Maintenance", key_days: 30 },
  { name: "Front Desk", key_days: 30 },
  { name: "Manager", key_days: 90 },
];

function migrate(db, done) {
  db.serialize(() => {
    MIGRATIONS.forEach((sql) => db.run(sql));
    // Check-in and check-out times (the original table only stored dates)
    db.run("ALTER TABLE Reservations ADD COLUMN check_in_time TEXT", () => {});
    db.run("ALTER TABLE Reservations ADD COLUMN check_out_time TEXT", () => {});
    db.run("SELECT 1", () => done && done());
  });
}

// ── Small helpers ─────────────────────────────────────────────────────────────
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
function str(v, min, max) {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return t.length >= min && t.length <= max ? t : null;
}
function isEmail(v) {
  return typeof v === "string" && v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}
function isDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function isTime(s) {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function startOfTodayIso() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}
function parseJson(s, fallback) {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
}
function cleanFloors(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > 60) return null;
  const out = [];
  for (const f of v) {
    if (!Number.isInteger(f) || f < -5 || f > 200) return null;
    if (!out.includes(f)) out.push(f);
  }
  return out.sort((a, b) => a - b);
}
function validPassword(pw) {
  return typeof pw === "string" && pw.length >= 10 && pw.length <= 128 && /[^A-Za-z0-9\s]/.test(pw);
}

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}
async function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored || "").split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, "hex"), 64);
  const expected = Buffer.from(hashHex, "hex");
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}
const DUMMY_HASH = "scrypt$00000000000000000000000000000000$" + "00".repeat(64);

// ── Mount ─────────────────────────────────────────────────────────────────────
function mount(app, deps) {
  const { db, dbRun, dbGet, dbAll, generateRawToken, hashToken, config } = deps;
  const linkReservation = deps.linkReservation || (async () => {});
  const PREFIX = `${config.SERVER.apiPrefix}/admin`;
  const router = express.Router();
  const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
  const production = process.env.NODE_ENV === "production";

  migrate(db);

  // ── CORS (strict allow-list) + no caching ───────────────────────────────────
  const allowed = (process.env.TAPD_ALLOWED_ORIGINS || "https://tapd.netlify.app")
    .split(",").map((s) => s.trim()).filter(Boolean);
  const localhostOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  router.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowed.includes(origin) || (!production && (localhostOrigin.test(origin) || origin === "null")))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  // ── Rate limits (in memory) ─────────────────────────────────────────────────
  const loginFails = new Map();
  const requestLog = new Map();
  function tooMany(map, key, max, windowMs) {
    const now = Date.now();
    const list = (map.get(key) || []).filter((t) => now - t < windowMs);
    map.set(key, list);
    return list.length >= max;
  }
  function note(map, key) {
    const list = map.get(key) || [];
    list.push(Date.now());
    map.set(key, list);
  }

  // ── Audit writer (dashboard actions show up in the live feed) ───────────────
  async function logEvent(type, hotelId, fields = {}) {
    await dbRun(
      `INSERT INTO AuditLog (event_type, token_hash, room_number, hotel_id, reservation_id, staff_id, actor_ip, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        type, fields.token_hash ?? null, fields.room_number ?? null, hotelId, fields.reservation_id ?? null,
        null, fields.ip ?? null, fields.details ? JSON.stringify(fields.details) : null,
      ]
    );
  }

  // ── Auth middleware ─────────────────────────────────────────────────────────
  async function requireAdmin(req, _res, next) {
    try {
      const header = req.headers.authorization || "";
      const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header);
      if (!m) throw httpError(401, "Please sign in.");
      const row = await dbGet(
        `SELECT s.id AS session_id, s.expires_at, a.id, a.name, a.email, a.hotel_id, a.status, h.name AS hotel_name
         FROM AdminSessions s JOIN AdminUsers a ON a.id = s.admin_id LEFT JOIN Hotels h ON h.id = a.hotel_id
         WHERE s.token_hash = ?`,
        [hashToken(m[1])]
      );
      if (!row || row.status !== "approved" || !row.hotel_id || new Date(row.expires_at) <= new Date()) {
        throw httpError(401, "Your session ended. Please sign in again.");
      }
      req.admin = { id: row.id, name: row.name, email: row.email, hotel_id: row.hotel_id, hotel_name: row.hotel_name, session_id: row.session_id, expires_at: row.expires_at };
      next();
    } catch (e) {
      next(e);
    }
  }

  // ── Auth routes ─────────────────────────────────────────────────────────────
  router.post("/auth/request", wrap(async (req, res) => {
    const ip = req.ip || "unknown";
    if (tooMany(requestLog, ip, 5, 3_600_000)) throw httpError(429, "Too many requests. Try again later.");
    note(requestLog, ip);
    const b = req.body || {};
    const name = str(b.name, 2, 80), hotel = str(b.hotel_name, 2, 120), role = str(b.job_role, 2, 80);
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (!name || !hotel || !role) throw httpError(400, "Please fill in every field.");
    if (!isEmail(email)) throw httpError(400, "Enter a valid email address.");
    if (!validPassword(b.password)) throw httpError(400, "Password needs 10 or more characters including a special character.");
    if (await dbGet("SELECT id FROM AdminUsers WHERE email = ?", [email])) {
      throw httpError(409, "A request for this email already exists.");
    }
    await dbRun(
      "INSERT INTO AdminUsers (name, email, password_hash, hotel_name, job_role) VALUES (?, ?, ?, ?, ?)",
      [name, email, await hashPassword(b.password), hotel, role]
    );
    res.status(201).json({ status: "pending", message: "Request received. Tapd will review it and email you." });
  }));

  router.post("/auth/login", wrap(async (req, res) => {
    const ip = req.ip || "unknown";
    const b = req.body || {};
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    const key = `${ip}|${email}`;
    if (tooMany(loginFails, key, 5, 900_000) || tooMany(loginFails, ip, 25, 900_000)) {
      throw httpError(429, "Too many attempts. Wait 15 minutes and try again.");
    }
    const row = email && typeof b.password === "string" && b.password.length <= 128
      ? await dbGet("SELECT * FROM AdminUsers WHERE email = ?", [email])
      : null;
    const good = await verifyPassword(typeof b.password === "string" ? b.password.slice(0, 128) : "", row ? row.password_hash : DUMMY_HASH);
    if (!row || !good) {
      note(loginFails, key);
      note(loginFails, ip);
      throw httpError(401, "Incorrect email or password.");
    }
    if (row.status === "pending") throw httpError(403, "Your access request is still being reviewed.");
    if (row.status === "denied" || !row.hotel_id) throw httpError(403, "This request wasn't approved.");
    const raw = crypto.randomBytes(32).toString("base64url");
    const expires = new Date(Date.now() + 12 * 3_600_000).toISOString();
    await dbRun("INSERT INTO AdminSessions (admin_id, token_hash, expires_at) VALUES (?, ?, ?)", [row.id, hashToken(raw), expires]);
    await dbRun("DELETE FROM AdminSessions WHERE expires_at < ?", [new Date().toISOString()]);
    const hotel = await dbGet("SELECT id, name FROM Hotels WHERE id = ?", [row.hotel_id]);
    res.json({ token: raw, expires_at: expires, admin: { name: row.name, email: row.email }, hotel });
  }));

  router.post("/auth/logout", requireAdmin, wrap(async (req, res) => {
    await dbRun("DELETE FROM AdminSessions WHERE id = ?", [req.admin.session_id]);
    res.json({ ok: true });
  }));

  router.get("/me", requireAdmin, (req, res) => {
    res.json({ admin: { name: req.admin.name, email: req.admin.email }, hotel: { id: req.admin.hotel_id, name: req.admin.hotel_name } });
  });

  // ── Events (door activity + dashboard actions) ──────────────────────────────
  const EVENT_SQL = `
    SELECT a.id, a.event_type, a.token_hash, a.room_number, a.hotel_id, a.reservation_id, a.details, a.created_at,
           rv.hotel_id AS rv_hotel, rv.guest_name AS guest_name,
           mk.hotel_id AS mk_hotel, mk.label AS mk_label,
           ds.name AS staff_name, hr.name AS staff_role
    FROM AuditLog a
    LEFT JOIN Reservations rv ON rv.id = a.reservation_id
    LEFT JOIN MasterKeys mk ON mk.token_hash = a.token_hash
    LEFT JOIN DashStaffKeys dk ON dk.token_hash = a.token_hash
    LEFT JOIN DashStaff ds ON ds.id = dk.staff_id
    LEFT JOIN HotelRoles hr ON hr.id = ds.role_id`;

  const DENY_TEXT = {
    room_mismatch: "key is for a different room",
    token_expired: "key expired",
    token_not_found: "unknown key",
    hash_mismatch: "invalid key",
    master_key_expired: "staff key expired",
    floor_not_allowed: "staff key not allowed on this floor",
  };

  let uniqueRoomHotel = new Map();
  async function refreshRoomMap() {
    const rows = await dbAll("SELECT room_number, COUNT(DISTINCT hotel_id) AS c, MIN(hotel_id) AS h FROM Rooms GROUP BY room_number");
    uniqueRoomHotel = new Map(rows.filter((r) => r.c === 1).map((r) => [r.room_number, r.h]));
  }

  function shape(r) {
    const d = parseJson(r.details, {});
    const hotel = r.hotel_id ?? r.rv_hotel ?? r.mk_hotel ?? (r.room_number ? uniqueRoomHotel.get(r.room_number) : undefined) ?? null;
    let who = null;
    let text = r.event_type;
    let result = "info";
    const staffName = r.staff_name || d.staff_name || null;
    const staffRole = r.staff_role || d.staff_role || null;
    switch (r.event_type) {
      case "verify_granted":
        result = "granted";
        if (d.key_type === "master") {
          who = { kind: "staff", name: staffName || r.mk_label || "Staff", role: staffRole };
          text = "opened with a staff key";
        } else {
          who = { kind: "guest", name: r.guest_name || "Guest", role: null };
          text = "opened with a guest key";
        }
        break;
      case "verify_denied":
        result = "denied";
        if (r.mk_label || staffName) who = { kind: "staff", name: staffName || r.mk_label, role: staffRole };
        else if (r.guest_name) who = { kind: "guest", name: r.guest_name, role: null };
        text = `was denied: ${DENY_TEXT[d.reason] || "not allowed"}`;
        break;
      case "token_issued":
        who = r.guest_name ? { kind: "guest", name: r.guest_name, role: null } : null;
        text = "guest key issued";
        break;
      case "token_reused": text = "guest key already active"; break;
      case "token_revoked": text = d.trigger === "pms_checkout" ? "key ended at check-out" : "guest key revoked"; break;
      case "master_key_issued": text = `staff key issued${d.label ? ": " + d.label : ""}`; break;
      case "master_key_revoked": text = `staff key revoked${d.label ? ": " + d.label : ""}`; break;
      case "pms_webhook": text = "check-in received from the booking system"; break;
      case "admin_check_in": text = `checked in${d.guest ? ": " + d.guest : ""}`; break;
      case "admin_check_out": text = `checked out${d.guest ? ": " + d.guest : ""}`; break;
      case "admin_reservation": text = `reservation added${d.guest ? ": " + d.guest : ""}`; break;
      case "admin_cancel": text = `reservation cancelled${d.guest ? ": " + d.guest : ""}`; break;
      case "admin_staff_added": text = `staff added: ${d.name || ""}`; break;
      case "admin_staff_removed": text = `staff removed: ${d.name || ""}`; break;
      case "admin_role_added": text = `role added: ${d.name || ""}`; break;
      case "admin_role_removed": text = `role removed: ${d.name || ""}`; break;
      case "admin_room_added": text = "room added"; break;
      case "admin_approval": text = `${d.decision === "approved" ? "approved" : "declined"} ${d.guest || "a guest"}`; break;
      default: text = r.event_type.replace(/_/g, " ");
    }
    return { id: r.id, at: r.created_at, type: r.event_type, room: r.room_number, result, who, text, by: d.by || null, h: hotel };
  }

  /** Newest first. Scans in batches until `limit` events for this hotel are found. */
  async function hotelEvents(hotelId, { limit = 100, before = null, room = null, doorsOnly = false, since = null } = {}) {
    await refreshRoomMap();
    const out = [];
    let cursor = before;
    for (let scanned = 0; out.length < limit && scanned < 6000; scanned += 400) {
      const rows = await dbAll(`${EVENT_SQL} ${cursor ? "WHERE a.id < ?" : ""} ORDER BY a.id DESC LIMIT 400`, cursor ? [cursor] : []);
      if (!rows.length) break;
      for (const r of rows) {
        cursor = r.id;
        const e = shape(r);
        if (e.h !== hotelId) continue;
        if (doorsOnly && e.type !== "verify_granted" && e.type !== "verify_denied") continue;
        if (room && e.room !== room) continue;
        if (since && e.at < since) return out;
        out.push(e);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  router.get("/events", requireAdmin, wrap(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 300);
    const before = parseInt(req.query.before, 10) || null;
    const room = typeof req.query.room === "string" && req.query.room.length <= 20 ? req.query.room : null;
    const doorsOnly = req.query.kind === "doors";
    const events = await hotelEvents(req.admin.hotel_id, { limit, before, room, doorsOnly });
    res.json(events.map(({ h, ...e }) => e));
  }));

  // Live stream (Server-Sent Events). The dashboard reads it with fetch so the key stays in a header.
  router.get("/stream", requireAdmin, wrap(async (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    const hotelId = req.admin.hotel_id;
    const expires = new Date(req.admin.expires_at).getTime();
    let last = (await dbGet("SELECT COALESCE(MAX(id),0) AS m FROM AuditLog")).m;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        if (Date.now() > expires) return end();
        await refreshRoomMap();
        const rows = await dbAll(`${EVENT_SQL} WHERE a.id > ? ORDER BY a.id ASC LIMIT 200`, [last]);
        for (const r of rows) {
          last = r.id;
          const e = shape(r);
          if (e.h === hotelId) {
            const { h, ...pub } = e;
            res.write(`id: ${pub.id}\ndata: ${JSON.stringify(pub)}\n\n`);
          }
        }
      } catch {
        /* keep the stream open; next tick retries */
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(tick, 1000);
    const beat = setInterval(() => res.write(": ping\n\n"), 15_000);
    function end() {
      clearInterval(timer);
      clearInterval(beat);
      res.end();
    }
    req.on("close", () => {
      clearInterval(timer);
      clearInterval(beat);
    });
  }));

  // ── Rooms with live status ──────────────────────────────────────────────────
  async function roomsSummary(hotelId) {
    const today = localDate();
    const rooms = await dbAll("SELECT id, room_number, floor, room_type FROM Rooms WHERE hotel_id = ? AND is_active = 1", [hotelId]);
    rooms.sort((a, b) => a.room_number.localeCompare(b.room_number, undefined, { numeric: true }));
    const stays = await dbAll(
      `SELECT r.id, r.room_id, r.guest_name, r.guest_email, r.check_in, r.check_out, r.check_in_time, r.check_out_time, r.status,
              (SELECT COUNT(*) FROM ActiveTokens t WHERE t.reservation_id = r.id AND t.expires_at > ?) AS key_active,
              (SELECT approval FROM GuestStays g WHERE g.reservation_id = r.id) AS approval
       FROM Reservations r WHERE r.hotel_id = ? AND r.status IN ('confirmed','checked_in') ORDER BY r.check_in`,
      [new Date().toISOString(), hotelId]
    );
    const doors = await hotelEvents(hotelId, { limit: 1500, doorsOnly: true });
    const midnight = startOfTodayIso();
    return rooms.map((room) => {
      const inHouse = stays.find((s) => s.room_id === room.id && s.status === "checked_in") || null;
      const next = inHouse ? null : stays.find((s) => s.room_id === room.id && s.status === "confirmed" && s.check_out >= today) || null;
      const stay = inHouse || next;
      let status = "vacant";
      if (inHouse) status = inHouse.check_out === today ? "departing" : inHouse.check_out < today ? "overdue" : "occupied";
      else if (next) status = next.check_in <= today ? "arriving" : "reserved";
      const mine = doors.filter((e) => e.room === room.room_number);
      const lastOpen = mine.find((e) => e.result === "granted") || null;
      return {
        id: room.id, room_number: room.room_number, floor: room.floor, room_type: room.room_type, status,
        stay: stay ? { ...stay, key_active: stay.key_active > 0 } : null,
        last_opened: lastOpen ? { at: lastOpen.at, who: lastOpen.who } : null,
        opens_today: mine.filter((e) => e.result === "granted" && e.at >= midnight).length,
      };
    });
  }

  router.get("/rooms", requireAdmin, wrap(async (req, res) => {
    res.json(await roomsSummary(req.admin.hotel_id));
  }));

  router.post("/rooms", requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const number = str(b.room_number, 1, 12);
    const floor = b.floor === null || b.floor === undefined || b.floor === "" ? null : Number(b.floor);
    if (!number) throw httpError(400, "Enter a room number.");
    if (floor !== null && (!Number.isInteger(floor) || floor < -5 || floor > 200)) throw httpError(400, "Floor must be a whole number.");
    const type = b.room_type ? str(b.room_type, 1, 40) : null;
    try {
      const info = await dbRun("INSERT INTO Rooms (hotel_id, room_number, floor, room_type) VALUES (?, ?, ?, ?)", [req.admin.hotel_id, number, floor, type]);
      await logEvent("admin_room_added", req.admin.hotel_id, { room_number: number, details: { by: req.admin.name } });
      res.status(201).json({ id: info.lastID, room_number: number });
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) throw httpError(409, "That room number already exists.");
      throw e;
    }
  }));

  router.get("/rooms/:id/history", requireAdmin, wrap(async (req, res) => {
    const room = await dbGet("SELECT id, room_number, floor FROM Rooms WHERE id = ? AND hotel_id = ?", [req.params.id, req.admin.hotel_id]);
    if (!room) throw httpError(404, "Room not found.");
    const stays = await dbAll(
      `SELECT id, guest_name, check_in, check_out, check_in_time, check_out_time, status FROM Reservations
       WHERE room_id = ? AND hotel_id = ? ORDER BY check_in DESC LIMIT 15`, [room.id, req.admin.hotel_id]);
    const events = (await hotelEvents(req.admin.hotel_id, { limit: 60, room: room.room_number })).map(({ h, ...e }) => e);
    res.json({ room, stays, events });
  }));

  // ── Reservations, check-in, check-out, guest keys ───────────────────────────
  function stayExpiry(resv) {
    const time = isTime(resv.check_out_time) ? resv.check_out_time : "11:00";
    return new Date(`${resv.check_out}T${time}:00`);
  }

  async function issueGuestKey(admin, resv, room, ip) {
    const expires = stayExpiry(resv);
    if (!(expires > new Date())) throw httpError(400, "This stay's check-out time has already passed.");
    const old = await dbGet("SELECT id, token_hash FROM ActiveTokens WHERE reservation_id = ?", [resv.id]);
    if (old) {
      await dbRun("DELETE FROM ActiveTokens WHERE id = ?", [old.id]);
      await logEvent("token_revoked", admin.hotel_id, { token_hash: old.token_hash, room_number: room.room_number, reservation_id: resv.id, ip, details: { by: admin.name, trigger: "reissued" } });
    }
    const raw = generateRawToken();
    const hash = hashToken(raw);
    await dbRun(
      "INSERT INTO ActiveTokens (room_id, reservation_id, room_number, token_hash, ip_address, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      [room.id, resv.id, room.room_number, hash, ip ?? null, expires.toISOString()]
    );
    await logEvent("token_issued", admin.hotel_id, { token_hash: hash, room_number: room.room_number, reservation_id: resv.id, ip, details: { by: admin.name } });
    return { raw_token: raw, expires_at: expires.toISOString() };
  }

  async function ownedStay(hotelId, id) {
    const resv = await dbGet(
      `SELECT r.*, rm.room_number FROM Reservations r JOIN Rooms rm ON rm.id = r.room_id
       WHERE r.id = ? AND r.hotel_id = ? AND rm.hotel_id = ?`, [id, hotelId, hotelId]);
    if (!resv) throw httpError(404, "Stay not found.");
    return resv;
  }

  router.get("/reservations", requireAdmin, wrap(async (req, res) => {
    const today = localDate();
    const scope = req.query.scope;
    let where = "";
    if (scope === "current") where = "AND r.status = 'checked_in'";
    else if (scope === "upcoming") where = "AND r.status = 'confirmed' AND r.check_out >= '" + today + "'";
    else if (scope === "past") where = "AND r.status IN ('checked_out','cancelled')";
    const rows = await dbAll(
      `SELECT r.id, r.room_id, rm.room_number, r.guest_name, r.guest_email, r.check_in, r.check_out, r.check_in_time, r.check_out_time, r.status,
              (SELECT COUNT(*) FROM ActiveTokens t WHERE t.reservation_id = r.id AND t.expires_at > ?) AS key_active,
              (SELECT approval FROM GuestStays g WHERE g.reservation_id = r.id) AS approval
       FROM Reservations r JOIN Rooms rm ON rm.id = r.room_id
       WHERE r.hotel_id = ? AND rm.hotel_id = ? ${where}
       ORDER BY r.check_in DESC, r.id DESC LIMIT 200`,
      [new Date().toISOString(), req.admin.hotel_id, req.admin.hotel_id]
    );
    res.json(rows.map((r) => ({ ...r, key_active: r.key_active > 0 })));
  }));

  router.post("/reservations", requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const hotelId = req.admin.hotel_id;
    const room = await dbGet("SELECT id, room_number FROM Rooms WHERE id = ? AND hotel_id = ? AND is_active = 1", [b.room_id, hotelId]);
    const guest = str(b.guest_name, 2, 80);
    const email = b.guest_email ? String(b.guest_email).trim().toLowerCase() : null;
    if (!room) throw httpError(404, "Room not found.");
    if (!guest) throw httpError(400, "Enter the guest's name.");
    if (email && !isEmail(email)) throw httpError(400, "That guest email doesn't look right.");
    if (!isDate(b.check_in) || !isDate(b.check_out)) throw httpError(400, "Choose check-in and check-out dates.");
    if (b.check_out <= b.check_in) throw httpError(400, "Check-out must be after check-in.");
    const tIn = b.check_in_time && isTime(b.check_in_time) ? b.check_in_time : "15:00";
    const tOut = b.check_out_time && isTime(b.check_out_time) ? b.check_out_time : "11:00";
    const clash = await dbGet(
      `SELECT id FROM Reservations WHERE room_id = ? AND status IN ('confirmed','checked_in') AND NOT (check_out <= ? OR check_in >= ?)`,
      [room.id, b.check_in, b.check_out]);
    if (clash) throw httpError(409, "That room is already booked for some of those dates.");
    const info = await dbRun(
      `INSERT INTO Reservations (hotel_id, room_id, guest_name, guest_email, check_in, check_out, status, pms_source, check_in_time, check_out_time)
       VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 'dashboard', ?, ?)`,
      [hotelId, room.id, guest, email, b.check_in, b.check_out, tIn, tOut]);
    const resv = await ownedStay(hotelId, info.lastID);
    await logEvent("admin_reservation", hotelId, { room_number: room.room_number, reservation_id: resv.id, ip: req.ip, details: { by: req.admin.name, guest } });
    await linkReservation(resv.id);
    const key = b.issue_key ? await issueGuestKey(req.admin, resv, room, req.ip) : null;
    res.status(201).json({ id: resv.id, key });
  }));

  router.post("/reservations/:id/check-in", requireAdmin, wrap(async (req, res) => {
    const resv = await ownedStay(req.admin.hotel_id, req.params.id);
    if (resv.status !== "confirmed") throw httpError(409, "Only upcoming stays can be checked in.");
    const busy = await dbGet("SELECT id FROM Reservations WHERE room_id = ? AND status = 'checked_in'", [resv.room_id]);
    if (busy) throw httpError(409, "That room still has a guest checked in.");
    const room = { id: resv.room_id, room_number: resv.room_number };
    const key = await issueGuestKey(req.admin, resv, room, req.ip);
    await dbRun("UPDATE Reservations SET status = 'checked_in', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", [resv.id]);
    await logEvent("admin_check_in", req.admin.hotel_id, { room_number: room.room_number, reservation_id: resv.id, ip: req.ip, details: { by: req.admin.name, guest: resv.guest_name } });
    res.json({ key });
  }));

  router.post("/reservations/:id/check-out", requireAdmin, wrap(async (req, res) => {
    const resv = await ownedStay(req.admin.hotel_id, req.params.id);
    if (resv.status !== "checked_in") throw httpError(409, "Only guests who are checked in can be checked out.");
    const tokens = await dbAll("SELECT id, token_hash FROM ActiveTokens WHERE reservation_id = ?", [resv.id]);
    for (const t of tokens) {
      await dbRun("DELETE FROM ActiveTokens WHERE id = ?", [t.id]);
      await logEvent("token_revoked", req.admin.hotel_id, { token_hash: t.token_hash, room_number: resv.room_number, reservation_id: resv.id, ip: req.ip, details: { by: req.admin.name, trigger: "pms_checkout" } });
    }
    await dbRun("UPDATE Reservations SET status = 'checked_out', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", [resv.id]);
    await logEvent("admin_check_out", req.admin.hotel_id, { room_number: resv.room_number, reservation_id: resv.id, ip: req.ip, details: { by: req.admin.name, guest: resv.guest_name } });
    res.json({ ok: true });
  }));

  router.post("/reservations/:id/cancel", requireAdmin, wrap(async (req, res) => {
    const resv = await ownedStay(req.admin.hotel_id, req.params.id);
    if (resv.status !== "confirmed") throw httpError(409, "Only upcoming stays can be cancelled.");
    await dbRun("DELETE FROM ActiveTokens WHERE reservation_id = ?", [resv.id]);
    await dbRun("UPDATE Reservations SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", [resv.id]);
    await logEvent("admin_cancel", req.admin.hotel_id, { room_number: resv.room_number, reservation_id: resv.id, ip: req.ip, details: { by: req.admin.name, guest: resv.guest_name } });
    res.json({ ok: true });
  }));

  router.post("/reservations/:id/key", requireAdmin, wrap(async (req, res) => {
    const resv = await ownedStay(req.admin.hotel_id, req.params.id);
    if (resv.status !== "checked_in" && resv.status !== "confirmed") throw httpError(409, "This stay is over.");
    const key = await issueGuestKey(req.admin, resv, { id: resv.room_id, room_number: resv.room_number }, req.ip);
    res.json({ key });
  }));

  // ── Roles ───────────────────────────────────────────────────────────────────
  function roleOut(r, count) {
    return { id: r.id, name: r.name, scope: r.scope_floors ? "floors" : "all", floors: parseJson(r.scope_floors, null), key_days: r.key_days, people: count };
  }
  function readRoleBody(b, partial) {
    const out = {};
    if (!partial || b.name !== undefined) {
      out.name = str(b.name, 2, 40);
      if (!out.name) throw httpError(400, "Role names are 2 to 40 characters.");
    }
    if (!partial || b.scope !== undefined) {
      if (b.scope === "floors") {
        out.floors = cleanFloors(b.floors);
        if (!out.floors) throw httpError(400, "Pick at least one floor.");
      } else if (b.scope === "all" || b.scope === undefined) {
        out.floors = null;
      } else throw httpError(400, "Scope must be all rooms or specific floors.");
      out.scopeSet = true;
    }
    if (!partial || b.key_days !== undefined) {
      const d = b.key_days === undefined ? 30 : Number(b.key_days);
      if (!Number.isInteger(d) || d < 1 || d > 365) throw httpError(400, "Key length must be 1 to 365 days.");
      out.key_days = d;
    }
    return out;
  }

  router.get("/roles", requireAdmin, wrap(async (req, res) => {
    const rows = await dbAll(
      `SELECT r.*, (SELECT COUNT(*) FROM DashStaff s WHERE s.role_id = r.id AND s.is_active = 1) AS people
       FROM HotelRoles r WHERE r.hotel_id = ? ORDER BY r.name COLLATE NOCASE`, [req.admin.hotel_id]);
    res.json(rows.map((r) => roleOut(r, r.people)));
  }));

  router.post("/roles", requireAdmin, wrap(async (req, res) => {
    const v = readRoleBody(req.body || {}, false);
    try {
      const info = await dbRun("INSERT INTO HotelRoles (hotel_id, name, scope_floors, key_days) VALUES (?, ?, ?, ?)",
        [req.admin.hotel_id, v.name, v.floors ? JSON.stringify(v.floors) : null, v.key_days]);
      await logEvent("admin_role_added", req.admin.hotel_id, { details: { by: req.admin.name, name: v.name } });
      res.status(201).json({ id: info.lastID });
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) throw httpError(409, "You already have a role with that name.");
      throw e;
    }
  }));

  router.patch("/roles/:id", requireAdmin, wrap(async (req, res) => {
    const role = await dbGet("SELECT * FROM HotelRoles WHERE id = ? AND hotel_id = ?", [req.params.id, req.admin.hotel_id]);
    if (!role) throw httpError(404, "Role not found.");
    const v = readRoleBody(req.body || {}, true);
    const name = v.name ?? role.name;
    const floors = v.scopeSet ? (v.floors ? JSON.stringify(v.floors) : null) : role.scope_floors;
    try {
      await dbRun("UPDATE HotelRoles SET name = ?, scope_floors = ?, key_days = ? WHERE id = ?", [name, floors, v.key_days ?? role.key_days, role.id]);
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) throw httpError(409, "You already have a role with that name.");
      throw e;
    }
    res.json({ ok: true });
  }));

  router.delete("/roles/:id", requireAdmin, wrap(async (req, res) => {
    const role = await dbGet("SELECT * FROM HotelRoles WHERE id = ? AND hotel_id = ?", [req.params.id, req.admin.hotel_id]);
    if (!role) throw httpError(404, "Role not found.");
    const n = (await dbGet("SELECT COUNT(*) AS n FROM DashStaff WHERE role_id = ? AND is_active = 1", [role.id])).n;
    if (n > 0) throw httpError(409, `Move or remove the ${n} ${n === 1 ? "person" : "people"} in this role first.`);
    await dbRun("DELETE FROM HotelRoles WHERE id = ?", [role.id]);
    await logEvent("admin_role_removed", req.admin.hotel_id, { details: { by: req.admin.name, name: role.name } });
    res.json({ ok: true });
  }));

  // ── Staff and staff keys ────────────────────────────────────────────────────
  async function ownedStaff(hotelId, id) {
    const s = await dbGet("SELECT * FROM DashStaff WHERE id = ? AND hotel_id = ? AND is_active = 1", [id, hotelId]);
    if (!s) throw httpError(404, "Staff member not found.");
    return s;
  }
  async function ownedRole(hotelId, id) {
    const r = await dbGet("SELECT * FROM HotelRoles WHERE id = ? AND hotel_id = ?", [id, hotelId]);
    if (!r) throw httpError(404, "Role not found.");
    return r;
  }
  async function revokeStaffKeys(admin, staff, ip) {
    const keys = await dbAll(
      `SELECT mk.id, mk.label, mk.token_hash FROM DashStaffKeys dk JOIN MasterKeys mk ON mk.id = dk.master_key_id
       WHERE dk.staff_id = ? AND mk.hotel_id = ? AND mk.is_active = 1`, [staff.id, admin.hotel_id]);
    for (const k of keys) {
      await dbRun("UPDATE MasterKeys SET is_active = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", [k.id]);
      await logEvent("master_key_revoked", admin.hotel_id, { token_hash: k.token_hash, ip, details: { by: admin.name, label: k.label } });
    }
    return keys.length;
  }

  router.get("/staff", requireAdmin, wrap(async (req, res) => {
    const rows = await dbAll(
      `SELECT s.id, s.name, s.email, s.role_id, r.name AS role_name FROM DashStaff s
       LEFT JOIN HotelRoles r ON r.id = s.role_id WHERE s.hotel_id = ? AND s.is_active = 1 ORDER BY s.name COLLATE NOCASE`,
      [req.admin.hotel_id]);
    const out = [];
    for (const s of rows) {
      const key = await dbGet(
        `SELECT mk.expires_at, mk.floors_allowed, mk.last_used_at FROM DashStaffKeys dk JOIN MasterKeys mk ON mk.id = dk.master_key_id
         WHERE dk.staff_id = ? AND mk.hotel_id = ? AND mk.is_active = 1 AND mk.expires_at > ? ORDER BY mk.id DESC LIMIT 1`,
        [s.id, req.admin.hotel_id, new Date().toISOString()]);
      out.push({ ...s, key: key ? { expires_at: key.expires_at, floors: parseJson(key.floors_allowed, null), last_used_at: key.last_used_at } : null });
    }
    res.json(out);
  }));

  router.post("/staff", requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const name = str(b.name, 2, 80);
    const email = b.email ? String(b.email).trim().toLowerCase() : null;
    if (!name) throw httpError(400, "Enter the person's name.");
    if (email && !isEmail(email)) throw httpError(400, "That email doesn't look right.");
    const role = await ownedRole(req.admin.hotel_id, b.role_id);
    const info = await dbRun("INSERT INTO DashStaff (hotel_id, role_id, name, email) VALUES (?, ?, ?, ?)", [req.admin.hotel_id, role.id, name, email]);
    await logEvent("admin_staff_added", req.admin.hotel_id, { details: { by: req.admin.name, name } });
    res.status(201).json({ id: info.lastID });
  }));

  router.patch("/staff/:id", requireAdmin, wrap(async (req, res) => {
    const s = await ownedStaff(req.admin.hotel_id, req.params.id);
    const b = req.body || {};
    const name = b.name !== undefined ? str(b.name, 2, 80) : s.name;
    if (!name) throw httpError(400, "Enter the person's name.");
    const role = b.role_id !== undefined ? await ownedRole(req.admin.hotel_id, b.role_id) : null;
    await dbRun("UPDATE DashStaff SET name = ?, role_id = ? WHERE id = ?", [name, role ? role.id : s.role_id, s.id]);
    res.json({ ok: true });
  }));

  router.delete("/staff/:id", requireAdmin, wrap(async (req, res) => {
    const s = await ownedStaff(req.admin.hotel_id, req.params.id);
    await revokeStaffKeys(req.admin, s, req.ip);
    await dbRun("UPDATE DashStaff SET is_active = 0 WHERE id = ?", [s.id]);
    await logEvent("admin_staff_removed", req.admin.hotel_id, { details: { by: req.admin.name, name: s.name } });
    res.json({ ok: true });
  }));

  router.post("/staff/:id/key", requireAdmin, wrap(async (req, res) => {
    const s = await ownedStaff(req.admin.hotel_id, req.params.id);
    if (!s.role_id) throw httpError(400, "Give this person a role first.");
    const role = await ownedRole(req.admin.hotel_id, s.role_id);
    const b = req.body || {};
    let floors;
    if (b.scope === "all") floors = null;
    else if (b.scope === "floors") {
      floors = cleanFloors(b.floors);
      if (!floors) throw httpError(400, "Pick at least one floor.");
    } else floors = parseJson(role.scope_floors, null);
    const days = b.days === undefined ? role.key_days : Number(b.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw httpError(400, "Key length must be 1 to 365 days.");
    await revokeStaffKeys(req.admin, s, req.ip);
    const raw = generateRawToken();
    const hash = hashToken(raw);
    const expires = new Date(Date.now() + days * 86_400_000).toISOString();
    const label = `${s.name} (${role.name})`;
    const info = await dbRun(
      "INSERT INTO MasterKeys (hotel_id, staff_id, label, token_hash, floors_allowed, expires_at) VALUES (?, NULL, ?, ?, ?, ?)",
      [req.admin.hotel_id, label, hash, floors ? JSON.stringify(floors) : null, expires]);
    await dbRun("INSERT INTO DashStaffKeys (staff_id, master_key_id, token_hash) VALUES (?, ?, ?)", [s.id, info.lastID, hash]);
    await logEvent("master_key_issued", req.admin.hotel_id, { token_hash: hash, ip: req.ip, details: { by: req.admin.name, label } });
    res.status(201).json({ raw_token: raw, expires_at: expires, floors, label });
  }));

  router.delete("/staff/:id/key", requireAdmin, wrap(async (req, res) => {
    const s = await ownedStaff(req.admin.hotel_id, req.params.id);
    const n = await revokeStaffKeys(req.admin, s, req.ip);
    res.json({ revoked: n });
  }));

  // ── Guest approvals ─────────────────────────────────────────────────────────
  // Accounts that were created but have not verified (ID scan or parent code) yet.
  // Demo mode shows every such account; otherwise only people with a stay at this hotel.
  const UNVERIFIED_SCOPE = (demo) => demo ? "" : "AND EXISTS (SELECT 1 FROM GuestStays gs JOIN Reservations r ON r.id = gs.reservation_id WHERE gs.guest_id = g.id AND r.hotel_id = ?)";
  router.get("/approvals", requireAdmin, wrap(async (req, res) => {
    const demo = process.env.TAPD_DEMO !== "off";
    const rows = await dbAll(
      `SELECT g.id, g.name, g.username, g.email, g.created_at FROM GuestUsers g WHERE g.verified = 0 ${UNVERIFIED_SCOPE(demo)} ORDER BY g.id DESC LIMIT 200`,
      demo ? [] : [req.admin.hotel_id]);
    res.json(rows);
  }));

  router.post("/approvals/:id/:decision", requireAdmin, wrap(async (req, res) => {
    const decision = req.params.decision;
    if (decision !== "approve" && decision !== "deny") throw httpError(404, "Not found.");
    const row = await dbGet(
      `SELECT gs.id, gs.reservation_id, g.name, r.hotel_id, rm.room_number FROM GuestStays gs
       JOIN GuestUsers g ON g.id = gs.guest_id JOIN Reservations r ON r.id = gs.reservation_id JOIN Rooms rm ON rm.id = r.room_id
       WHERE gs.id = ? AND r.hotel_id = ? AND rm.hotel_id = ?`, [req.params.id, req.admin.hotel_id, req.admin.hotel_id]);
    if (!row) throw httpError(404, "Approval not found.");
    const value = decision === "approve" ? "approved" : "denied";
    await dbRun("UPDATE GuestStays SET approval = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", [value, req.admin.name, row.id]);
    if (value === "denied") {
      const toks = await dbAll("SELECT id, token_hash FROM ActiveTokens WHERE reservation_id = ?", [row.reservation_id]);
      for (const t of toks) {
        await dbRun("DELETE FROM ActiveTokens WHERE id = ?", [t.id]);
        await logEvent("token_revoked", req.admin.hotel_id, { token_hash: t.token_hash, room_number: row.room_number, reservation_id: row.reservation_id, ip: req.ip, details: { by: req.admin.name, trigger: "approval_denied" } });
      }
    }
    await logEvent("admin_approval", req.admin.hotel_id, { room_number: row.room_number, reservation_id: row.reservation_id, ip: req.ip, details: { by: req.admin.name, guest: row.name, decision: value } });
    res.json({ approval: value });
  }));

  // ── Overview ────────────────────────────────────────────────────────────────
  router.get("/overview", requireAdmin, wrap(async (req, res) => {
    const hotelId = req.admin.hotel_id;
    const rooms = await roomsSummary(hotelId);
    const count = (s) => rooms.filter((r) => r.status === s).length;
    const doors = await hotelEvents(hotelId, { limit: 1500, doorsOnly: true, since: startOfTodayIso() });
    const recent = (await hotelEvents(hotelId, { limit: 12 })).map(({ h, ...e }) => e);
    const staffKeys = await dbGet(
      `SELECT COUNT(*) AS n FROM MasterKeys WHERE hotel_id = ? AND is_active = 1 AND expires_at > ?`, [hotelId, new Date().toISOString()]);
    res.json({
      hotel: { id: hotelId, name: req.admin.hotel_name },
      today: localDate(),
      totals: {
        rooms: rooms.length,
        occupied: count("occupied") + count("departing") + count("overdue"),
        arriving: count("arriving"),
        departing: count("departing") + count("overdue"),
        vacant: count("vacant") + count("reserved"),
      },
      door_events_today: doors.filter((e) => e.result === "granted").length,
      denied_today: doors.filter((e) => e.result === "denied").length,
      active_staff_keys: staffKeys.n,
      pending_approvals: (await dbGet(
        `SELECT COUNT(*) AS n FROM GuestUsers g WHERE g.verified = 0 ${UNVERIFIED_SCOPE(process.env.TAPD_DEMO !== "off")}`,
        process.env.TAPD_DEMO !== "off" ? [] : [hotelId])).n,
      recent,
    });
  }));

  // ── Wire up ─────────────────────────────────────────────────────────────────
  app.use(PREFIX, router);

  console.log(`[tapd] Hotel dashboard      → http://localhost:${config.SERVER.port}/admin`);
  return { hotelEvents, shape };
}

module.exports = mount;
module.exports.migrate = migrate;
module.exports.DEFAULT_ROLES = DEFAULT_ROLES;
module.exports.hashPassword = hashPassword;
