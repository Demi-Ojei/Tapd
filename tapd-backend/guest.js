"use strict";

/**
 * TAPD — Guest accounts, cards, wraps, wallet, and sharing
 * File: guest.js  (mounted from server.js)
 *
 * How a guest gets a key:
 *   1. They create an account and verify (ID scan, or a parent code if 13 to 17).
 *   2. The hotel adds their stay with the same email. The two link up automatically.
 *   3. An account made without verifying has no key until it verifies. A verified guest is approved automatically (only unverified accounts wait for the hotel).
 *   4. When check-in time starts, the key unlocks. Before that the card shows a countdown.
 *
 * The guest's key is derived from a server secret, so the raw key is never stored
 * (only its hash, like every other Tapd key). Removing a shared person changes the
 * key version, which makes every older copy stop working.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const C = require("./common");
const W = require("./wallet");

const TABLES = [
  `CREATE TABLE IF NOT EXISTS GuestUsers (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    age_group     TEXT NOT NULL CHECK(age_group IN ('adult','teen')),
    id_status     TEXT NOT NULL CHECK(id_status IN ('demo_id','guardian_verified')),
    guardian_masked TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS GuestSessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    guest_id   INTEGER NOT NULL REFERENCES GuestUsers(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS GuestProofs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    kind         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    contact_hash TEXT,
    code_hash    TEXT,
    masked       TEXT,
    attempts     INTEGER NOT NULL DEFAULT 0,
    used         INTEGER NOT NULL DEFAULT 0,
    expires_at   TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS GuestStays (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER NOT NULL UNIQUE REFERENCES Reservations(id) ON DELETE CASCADE,
    guest_id       INTEGER NOT NULL REFERENCES GuestUsers(id) ON DELETE CASCADE,
    approval       TEXT NOT NULL DEFAULT 'pending' CHECK(approval IN ('pending','approved','denied')),
    decided_by     TEXT,
    decided_at     TEXT,
    wrap           TEXT NOT NULL DEFAULT 'midnight',
    key_version    INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS GuestShares (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    stay_id    INTEGER NOT NULL REFERENCES GuestStays(id) ON DELETE CASCADE,
    from_guest INTEGER NOT NULL REFERENCES GuestUsers(id) ON DELETE CASCADE,
    to_guest   INTEGER NOT NULL REFERENCES GuestUsers(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(stay_id, to_guest)
  )`,
  `CREATE TABLE IF NOT EXISTS WalletLinks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    guest_id   INTEGER NOT NULL,
    stay_id    INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0
  )`,
];

function migrate(db, done) {
  db.serialize(() => {
    TABLES.forEach((sql) => db.run(sql));
    // verified = 0 means the account was created but the ID / parent check is not done yet (error ignored if the column already exists)
    db.run("ALTER TABLE GuestUsers ADD COLUMN verified INTEGER NOT NULL DEFAULT 1", () => {});
    db.run("SELECT 1", () => done && done());
  });
}

const DEFAULT_IN = "15:00";
const DEFAULT_OUT = "11:00";
const stayStart = (r) => new Date(`${r.check_in}T${C.isTime(r.check_in_time) ? r.check_in_time : DEFAULT_IN}:00`);
const stayEnd = (r) => new Date(`${r.check_out}T${C.isTime(r.check_out_time) ? r.check_out_time : DEFAULT_OUT}:00`);
function prettyWhen(date, time, def) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (C.isTime(time) ? time : def).split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm);
  return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " · " +
    dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function parseContact(raw) {
  const text = String(raw || "").trim();
  if (text.includes("@")) {
    const email = text.toLowerCase();
    if (!C.isEmail(email)) return null;
    const [local, domain] = email.split("@");
    return { kind: "email", value: email, masked: `${local.charAt(0)}***@${domain}` };
  }
  const digits = text.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (ten.length !== 10) return null;
  return { kind: "phone", value: `+1${ten}`, masked: `***-***-${ten.slice(6)}` };
}

function mount(app, deps) {
  const { db, dbRun, dbGet, dbAll, hashToken, config } = deps;
  const PREFIX = `${config.SERVER.apiPrefix}/guest`;
  const router = express.Router();
  const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
  const limiter = C.makeLimiter();
  const DEMO = process.env.TAPD_DEMO !== "off";

  migrate(db);
  router.use(C.corsMiddleware());

  // ── Secret used to derive guest keys ────────────────────────────────────────
  let secretCache = null;
  function secret() {
    if (secretCache) return secretCache;
    if (process.env.TAPD_SECRET && process.env.TAPD_SECRET.length >= 32) return (secretCache = process.env.TAPD_SECRET);
    const file = process.env.TAPD_SECRET_FILE || path.join(__dirname, "tapd.secret");
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    return (secretCache = fs.readFileSync(file, "utf8").trim());
  }
  const deriveToken = (reservationId, version) =>
    crypto.createHmac("sha256", secret()).update(`tapd-stay-key|${reservationId}|${version}`).digest("base64url");

  async function logEvent(type, hotelId, fields = {}) {
    await dbRun(
      `INSERT INTO AuditLog (event_type, token_hash, room_number, hotel_id, reservation_id, actor_ip, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [type, fields.token_hash ?? null, fields.room_number ?? null, hotelId, fields.reservation_id ?? null, fields.ip ?? null,
        fields.details ? JSON.stringify(fields.details) : null]
    );
  }

  // ── Linking stays to guest accounts by email ────────────────────────────────
  // A guest who verified (ID scan, or a parent code for 13 to 17) is approved automatically.
  // Before check-in time the card just shows a countdown. Only unverified accounts wait for the hotel.
  const isVerified = (g) => !!g && g.verified !== 0;
  async function linkByEmail(guest) {
    const g = guest.verified === undefined ? await dbGet("SELECT id, email, id_status, verified FROM GuestUsers WHERE id = ?", [guest.id]) : guest;
    const ok = isVerified(g);
    const rows = await dbAll(
      `SELECT id FROM Reservations WHERE lower(guest_email) = ? AND status IN ('confirmed','checked_in') AND check_out >= ?`,
      [guest.email, C.localDate()]);
    for (const r of rows) await linkStay(r.id, guest.id, ok);
    if (ok) await dbRun("UPDATE GuestStays SET approval = 'approved', decided_by = 'Auto (ID verified)', decided_at = ? WHERE guest_id = ? AND approval = 'pending'", [new Date().toISOString(), guest.id]);
  }
  async function linkStay(reservationId, guestId, verified) {
    if (verified) await dbRun("INSERT OR IGNORE INTO GuestStays (reservation_id, guest_id, approval, decided_by, decided_at) VALUES (?, ?, 'approved', 'Auto (ID verified)', ?)", [reservationId, guestId, new Date().toISOString()]);
    else await dbRun("INSERT OR IGNORE INTO GuestStays (reservation_id, guest_id) VALUES (?, ?)", [reservationId, guestId]);
  }
  async function linkReservation(reservationId) {
    const r = await dbGet("SELECT id, guest_email FROM Reservations WHERE id = ?", [reservationId]);
    if (!r || !r.guest_email) return;
    const g = await dbGet("SELECT id, id_status, verified FROM GuestUsers WHERE email = ?", [r.guest_email.trim().toLowerCase()]);
    if (g) await linkStay(r.id, g.id, isVerified(g));
  }

  // ── Guest sessions ──────────────────────────────────────────────────────────
  async function requireGuest(req, _res, next) {
    try {
      const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || "");
      if (!m) throw C.httpError(401, "Please sign in.");
      const row = await dbGet(
        `SELECT s.id AS session_id, s.expires_at, g.* FROM GuestSessions s JOIN GuestUsers g ON g.id = s.guest_id WHERE s.token_hash = ?`,
        [hashToken(m[1])]);
      if (!row || new Date(row.expires_at) <= new Date()) throw C.httpError(401, "Your session ended. Please sign in again.");
      req.guest = row;
      next();
    } catch (e) { next(e); }
  }
  const profile = (g) => ({ name: g.name, username: g.username, email: g.email, age_group: g.age_group, id_status: g.verified === 0 ? "unverified" : g.id_status, verified: g.verified !== 0 });
  const requireVerified = (req, _res, next) => (req.guest.verified === 0 ? next(C.httpError(403, "Verify to unlock your key.")) : next());

  async function startSession(guestId) {
    const raw = crypto.randomBytes(32).toString("base64url");
    const expires = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await dbRun("INSERT INTO GuestSessions (guest_id, token_hash, expires_at) VALUES (?, ?, ?)", [guestId, hashToken(raw), expires]);
    await dbRun("DELETE FROM GuestSessions WHERE expires_at < ?", [new Date().toISOString()]);
    return { token: raw, expires_at: expires };
  }

  // ── Public config ───────────────────────────────────────────────────────────
  router.get("/config", (_req, res) => {
    res.json({ demo: DEMO, wallet: { apple: W.appleConfigured(), google: W.googleConfigured() }, wraps: W.WRAPS });
  });

  // ── Verification (demo ID scan and parent code) ─────────────────────────────
  async function makeProof(kind, extra = {}) {
    const raw = crypto.randomBytes(24).toString("base64url");
    await dbRun(
      "INSERT INTO GuestProofs (kind, token_hash, contact_hash, masked, expires_at) VALUES (?, ?, ?, ?, ?)",
      [kind, hashToken(raw), extra.contact_hash ?? null, extra.masked ?? null, new Date(Date.now() + 30 * 60_000).toISOString()]);
    return raw;
  }

  router.post("/verify/id-demo", wrap(async (req, res) => {
    if (!DEMO) throw C.httpError(501, "ID checks aren't connected yet.");
    const ip = req.ip || "x";
    if (limiter.tooMany("id|" + ip, 20, 3_600_000)) throw C.httpError(429, "Too many tries. Try again later.");
    limiter.note("id|" + ip);
    res.json({ proof: await makeProof("id"), demo: true });
  }));

  router.post("/verify/guardian/send", wrap(async (req, res) => {
    if (!DEMO) throw C.httpError(501, "Parent codes aren't connected yet.");
    const ip = req.ip || "x";
    const contact = parseContact((req.body || {}).contact);
    if (!contact) throw C.httpError(400, "Enter a parent or guardian's email or 10 digit phone number.");
    const ch = C.sha256(`${contact.kind}:${contact.value}`);
    if (limiter.tooMany("gs|" + ip, 8, 3_600_000) || limiter.tooMany("gs|" + ch, 5, 3_600_000)) throw C.httpError(429, "Too many codes sent. Try again later.");
    limiter.note("gs|" + ip); limiter.note("gs|" + ch);
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    await dbRun("UPDATE GuestProofs SET used = 1 WHERE kind = 'guardian_code' AND contact_hash = ? AND used = 0", [ch]);
    await dbRun(
      "INSERT INTO GuestProofs (kind, token_hash, contact_hash, code_hash, masked, expires_at) VALUES ('guardian_code', ?, ?, ?, ?, ?)",
      [hashToken(crypto.randomBytes(16).toString("hex")), ch, C.sha256(`${code}|${ch}`), contact.masked, new Date(Date.now() + 10 * 60_000).toISOString()]);
    // DEMO: the code is returned so you can test. A real version texts or emails it instead.
    res.json({ masked: contact.masked, demo_code: code, demo: true });
  }));

  router.post("/verify/guardian/confirm", wrap(async (req, res) => {
    const b = req.body || {};
    const contact = parseContact(b.contact);
    if (!contact || typeof b.code !== "string" || !/^\d{6}$/.test(b.code)) throw C.httpError(400, "Enter the 6 digit code.");
    const ch = C.sha256(`${contact.kind}:${contact.value}`);
    const row = await dbGet(
      "SELECT * FROM GuestProofs WHERE kind = 'guardian_code' AND contact_hash = ? AND used = 0 ORDER BY id DESC LIMIT 1", [ch]);
    if (!row) throw C.httpError(400, "Send a code first.");
    if (new Date(row.expires_at) <= new Date()) throw C.httpError(400, "That code expired. Send a new one.");
    if (row.attempts >= 5) throw C.httpError(429, "Too many tries. Send a new code.");
    await dbRun("UPDATE GuestProofs SET attempts = attempts + 1 WHERE id = ?", [row.id]);
    if (!C.safeEqual(row.code_hash, C.sha256(`${b.code}|${ch}`))) throw C.httpError(400, "That code doesn't match.");
    await dbRun("UPDATE GuestProofs SET used = 1 WHERE id = ?", [row.id]);
    res.json({ proof: await makeProof("guardian", { contact_hash: ch, masked: contact.masked }), masked: contact.masked });
  }));

  // ── Accounts ────────────────────────────────────────────────────────────────
  router.post("/auth/signup", wrap(async (req, res) => {
    const ip = req.ip || "x";
    if (limiter.tooMany("su|" + ip, parseInt(process.env.TAPD_SIGNUP_LIMIT, 10) || 10, 3_600_000)) throw C.httpError(429, "Too many sign ups. Try again later.");
    limiter.note("su|" + ip);
    const b = req.body || {};
    const name = C.str(b.name, 2, 60);
    const username = String(b.username || "").trim().replace(/^@+/, "").toLowerCase();
    const email = String(b.email || "").trim().toLowerCase();
    if (!name) throw C.httpError(400, "Enter your full name.");
    if (!C.validUsername(username)) throw C.httpError(400, "Usernames are 3 to 20 letters, numbers or underscores, starting with a letter.");
    if (!C.isEmail(email)) throw C.httpError(400, "Enter a valid email address.");
    if (!C.validGuestPassword(b.password)) throw C.httpError(400, "Password needs at least 8 characters and one special character.");
    if (!b.proof && !b.age_group) {
      // Account first, verification later. Until they verify there is no key.
      if (await dbGet("SELECT id FROM GuestUsers WHERE email = ?", [email])) throw C.httpError(409, "An account with this email already exists. Try signing in.");
      if (await dbGet("SELECT id FROM GuestUsers WHERE username = ?", [username])) throw C.httpError(409, "That @username is taken.");
      const u = await dbRun(
        "INSERT INTO GuestUsers (name, username, email, password_hash, age_group, id_status, verified) VALUES (?, ?, ?, ?, 'adult', 'demo_id', 0)",
        [name, username, email, await C.hashPassword(b.password)]);
      await linkByEmail({ id: u.lastID, email, verified: 0 });
      const sess = await startSession(u.lastID);
      return res.status(201).json({ ...sess, guest: { name, username, email, age_group: "adult", id_status: "unverified", verified: false } });
    }
    if (b.age_group !== "adult" && b.age_group !== "teen") throw C.httpError(400, "Choose your age group.");
    const proof = typeof b.proof === "string" ? await dbGet("SELECT * FROM GuestProofs WHERE token_hash = ?", [hashToken(b.proof)]) : null;
    const wantKind = b.age_group === "adult" ? "id" : "guardian";
    if (!proof || proof.kind !== wantKind || proof.used || new Date(proof.expires_at) <= new Date()) {
      throw C.httpError(400, "Please finish the verification step first.");
    }
    if (b.age_group === "teen" && proof.contact_hash === C.sha256(`email:${email}`)) {
      throw C.httpError(400, "Use a parent or guardian's contact, not your own.");
    }
    if (await dbGet("SELECT id FROM GuestUsers WHERE email = ?", [email])) throw C.httpError(409, "An account with this email already exists. Try signing in.");
    if (await dbGet("SELECT id FROM GuestUsers WHERE username = ?", [username])) throw C.httpError(409, "That @username is taken.");
    const info = await dbRun(
      "INSERT INTO GuestUsers (name, username, email, password_hash, age_group, id_status, guardian_masked) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [name, username, email, await C.hashPassword(b.password), b.age_group, b.age_group === "adult" ? "demo_id" : "guardian_verified", proof.masked ?? null]);
    await dbRun("UPDATE GuestProofs SET used = 1 WHERE id = ?", [proof.id]);
    const guest = { id: info.lastID, email };
    await linkByEmail(guest);
    const session = await startSession(guest.id);
    res.status(201).json({ ...session, guest: { name, username, email, age_group: b.age_group, id_status: b.age_group === "adult" ? "demo_id" : "guardian_verified" } });
  }));

  router.post("/auth/login", wrap(async (req, res) => {
    const ip = req.ip || "x";
    const b = req.body || {};
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    const key = `gl|${ip}|${email}`;
    if (limiter.tooMany(key, 5, 900_000) || limiter.tooMany("gl|" + ip, 25, 900_000)) throw C.httpError(429, "Too many attempts. Wait 15 minutes and try again.");
    const row = email && typeof b.password === "string" && b.password.length <= 128 ? await dbGet("SELECT * FROM GuestUsers WHERE email = ?", [email]) : null;
    const good = await C.verifyPassword(typeof b.password === "string" ? b.password.slice(0, 128) : "", row ? row.password_hash : C.DUMMY_HASH);
    if (!row || !good) {
      limiter.note(key); limiter.note("gl|" + ip);
      throw C.httpError(401, "Incorrect email or password.");
    }
    await linkByEmail(row);
    res.json({ ...(await startSession(row.id)), guest: profile(row) });
  }));

  router.post("/verify/complete", requireGuest, wrap(async (req, res) => {
    const b = req.body || {};
    if (b.age_group !== "adult" && b.age_group !== "teen") throw C.httpError(400, "Choose your age group.");
    const proof = typeof b.proof === "string" ? await dbGet("SELECT * FROM GuestProofs WHERE token_hash = ?", [hashToken(b.proof)]) : null;
    const wantKind = b.age_group === "adult" ? "id" : "guardian";
    if (!proof || proof.kind !== wantKind || proof.used || new Date(proof.expires_at) <= new Date()) throw C.httpError(400, "Please finish the verification step first.");
    if (b.age_group === "teen" && proof.contact_hash === C.sha256(`email:${req.guest.email}`)) throw C.httpError(400, "Use a parent or guardian's contact, not your own.");
    await dbRun("UPDATE GuestUsers SET verified = 1, age_group = ?, id_status = ?, guardian_masked = ? WHERE id = ?",
      [b.age_group, b.age_group === "adult" ? "demo_id" : "guardian_verified", proof.masked ?? null, req.guest.id]);
    await dbRun("UPDATE GuestProofs SET used = 1 WHERE id = ?", [proof.id]);
    const g = await dbGet("SELECT * FROM GuestUsers WHERE id = ?", [req.guest.id]);
    await linkByEmail(g); // approves any waiting stays
    res.json({ guest: profile(g) });
  }));

  router.post("/auth/logout", requireGuest, wrap(async (req, res) => {
    await dbRun("DELETE FROM GuestSessions WHERE id = ?", [req.guest.session_id]);
    res.json({ ok: true });
  }));

  router.get("/me", requireGuest, (req, res) => res.json({ guest: profile(req.guest) }));

  router.post("/auth/change-password", requireGuest, wrap(async (req, res) => {
    const b = req.body || {};
    if (limiter.tooMany("cp|" + req.guest.id, 8, 900_000)) throw C.httpError(429, "Too many tries. Wait a few minutes.");
    limiter.note("cp|" + req.guest.id);
    if (typeof b.current !== "string" || !(await C.verifyPassword(b.current.slice(0, 128), req.guest.password_hash))) throw C.httpError(400, "Your current password is incorrect.");
    if (!C.validGuestPassword(b.next)) throw C.httpError(400, "New password needs at least 8 characters and one special character.");
    if (b.next === b.current) throw C.httpError(400, "Choose a password different from your current one.");
    await dbRun("UPDATE GuestUsers SET password_hash = ? WHERE id = ?", [await C.hashPassword(b.next), req.guest.id]);
    await dbRun("DELETE FROM GuestSessions WHERE guest_id = ? AND id != ?", [req.guest.id, req.guest.session_id]);
    res.json({ ok: true });
  }));

  // ── Stays and cards ─────────────────────────────────────────────────────────
  const STAY_SQL = `
    SELECT gs.id, gs.reservation_id, gs.guest_id, gs.approval, gs.wrap, gs.key_version,
           r.hotel_id, r.room_id, r.check_in, r.check_out, r.check_in_time, r.check_out_time, r.status, r.guest_name,
           rm.room_number, rm.floor, h.name AS hotel_name, g.name AS owner_name, g.username AS owner_username
    FROM GuestStays gs
    JOIN Reservations r ON r.id = gs.reservation_id
    JOIN Rooms rm ON rm.id = r.room_id
    JOIN Hotels h ON h.id = r.hotel_id
    JOIN GuestUsers g ON g.id = gs.guest_id`;

  function stateOf(s, now = new Date()) {
    if (s.status === "cancelled" || s.status === "checked_out") return "ended";
    if (s.approval === "pending") return "awaiting_approval";
    if (s.approval === "denied") return "denied";
    if (now < stayStart(s)) return "not_yet";
    if (now >= stayEnd(s)) return "ended";
    return "available";
  }

  function view(s, kind, now = new Date()) {
    const state = stateOf(s, now);
    return {
      id: s.id, kind, state, wrap: s.wrap, hotel: s.hotel_name,
      shared_by: kind === "shared" ? { name: s.owner_name, username: s.owner_username } : null,
      room: state === "available" ? s.room_number : null,
      floor: state === "available" ? s.floor : null,
      guest_name: s.owner_name,
      check_in: { date: s.check_in, time: C.isTime(s.check_in_time) ? s.check_in_time : DEFAULT_IN, text: prettyWhen(s.check_in, s.check_in_time, DEFAULT_IN) },
      check_out: { date: s.check_out, time: C.isTime(s.check_out_time) ? s.check_out_time : DEFAULT_OUT, text: prettyWhen(s.check_out, s.check_out_time, DEFAULT_OUT) },
      available_at: stayStart(s).toISOString(), ends_at: stayEnd(s).toISOString(), now: now.toISOString(),
    };
  }

  /** Makes sure the stay has a live key and returns the raw key. */
  async function ensureKey(s, ip) {
    const raw = deriveToken(s.reservation_id, s.key_version);
    const hash = hashToken(raw);
    const existing = await dbGet("SELECT id, token_hash FROM ActiveTokens WHERE reservation_id = ?", [s.reservation_id]);
    if (existing && existing.token_hash === hash) return raw;
    if (existing) {
      await dbRun("DELETE FROM ActiveTokens WHERE id = ?", [existing.id]);
      await logEvent("token_revoked", s.hotel_id, { token_hash: existing.token_hash, room_number: s.room_number, reservation_id: s.reservation_id, ip, details: { trigger: "guest_card" } });
    }
    await dbRun("INSERT INTO ActiveTokens (room_id, reservation_id, room_number, token_hash, ip_address, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      [s.room_id, s.reservation_id, s.room_number, hash, ip ?? null, stayEnd(s).toISOString()]);
    await logEvent("token_issued", s.hotel_id, { token_hash: hash, room_number: s.room_number, reservation_id: s.reservation_id, ip, details: { by: "guest card" } });
    return raw;
  }

  /** The stay if this guest owns it or was shared it. */
  async function accessibleStay(guestId, stayId) {
    const s = await dbGet(`${STAY_SQL} WHERE gs.id = ?`, [stayId]);
    if (!s) throw C.httpError(404, "Stay not found.");
    if (s.guest_id === guestId) return { s, kind: "mine" };
    const share = await dbGet("SELECT id FROM GuestShares WHERE stay_id = ? AND to_guest = ?", [stayId, guestId]);
    if (!share) throw C.httpError(404, "Stay not found.");
    return { s, kind: "shared" };
  }

  router.get("/stays", requireGuest, wrap(async (req, res) => {
    await linkByEmail(req.guest);
    if (req.guest.verified === 0) return res.json({ mine: [], shared: [], verification_required: true });
    const now = new Date();
    const mine = await dbAll(`${STAY_SQL} WHERE gs.guest_id = ? ORDER BY r.check_in DESC`, [req.guest.id]);
    const shared = await dbAll(`${STAY_SQL} JOIN GuestShares sh ON sh.stay_id = gs.id WHERE sh.to_guest = ? ORDER BY r.check_in DESC`, [req.guest.id]);
    res.json({
      mine: mine.map((s) => view(s, "mine", now)),
      shared: shared.map((s) => view(s, "shared", now)),
    });
  }));

  router.get("/stays/:id", requireGuest, requireVerified, wrap(async (req, res) => {
    const { s, kind } = await accessibleStay(req.guest.id, req.params.id);
    const out = view(s, kind);
    if (out.state === "available") out.key = { token: await ensureKey(s, req.ip), version: s.key_version };
    res.json(out);
  }));

  router.patch("/stays/:id/wrap", requireGuest, requireVerified, wrap(async (req, res) => {
    const { s, kind } = await accessibleStay(req.guest.id, req.params.id);
    if (kind !== "mine") throw C.httpError(403, "Only the person who booked can change the card color.");
    const wrapId = (req.body || {}).wrap;
    if (!Object.prototype.hasOwnProperty.call(W.WRAPS, wrapId)) throw C.httpError(400, "Choose one of the card colors.");
    await dbRun("UPDATE GuestStays SET wrap = ? WHERE id = ?", [wrapId, s.id]);
    res.json({ wrap: wrapId });
  }));

  async function walletCard(req) {
    const { s } = await accessibleStay(req.guest.id, req.params.id);
    if (stateOf(s) !== "available") throw C.httpError(409, "Your key isn't available yet.");
    return {
      stayId: s.id, version: s.key_version, hotelName: s.hotel_name, room: s.room_number, guestName: req.guest.name,
      checkInText: prettyWhen(s.check_in, s.check_in_time, DEFAULT_IN), checkOutText: prettyWhen(s.check_out, s.check_out_time, DEFAULT_OUT),
      token: await ensureKey(s, req.ip), wrap: s.wrap,
    };
  }

  router.post("/stays/:id/wallet/google", requireGuest, requireVerified, wrap(async (req, res) => {
    const card = await walletCard(req);
    if (!W.googleConfigured()) return res.json({ configured: false });
    const origins = (process.env.TAPD_ALLOWED_ORIGINS || "https://tapd.netlify.app").split(",").map((x) => x.trim()).filter(Boolean);
    res.json({ configured: true, url: W.googleSaveUrl(card, origins) });
  }));

  router.post("/stays/:id/wallet/apple-link", requireGuest, requireVerified, wrap(async (req, res) => {
    await walletCard(req);
    if (!W.appleConfigured()) return res.json({ configured: false });
    const raw = crypto.randomBytes(24).toString("base64url");
    await dbRun("INSERT INTO WalletLinks (token_hash, guest_id, stay_id, expires_at) VALUES (?, ?, ?, ?)",
      [hashToken(raw), req.guest.id, Number(req.params.id), new Date(Date.now() + 5 * 60_000).toISOString()]);
    res.json({ configured: true, url: `${PREFIX}/wallet/apple/${raw}.pkpass` });
  }));

  router.get("/wallet/apple/:file", wrap(async (req, res) => {
    const m = /^([A-Za-z0-9_-]{20,60})\.pkpass$/.exec(req.params.file);
    if (!m) throw C.httpError(404, "Not found.");
    const link = await dbGet("SELECT * FROM WalletLinks WHERE token_hash = ?", [hashToken(m[1])]);
    if (!link || link.used || new Date(link.expires_at) <= new Date()) throw C.httpError(404, "This link expired. Try adding to Wallet again.");
    await dbRun("UPDATE WalletLinks SET used = 1 WHERE id = ?", [link.id]);
    const guest = await dbGet("SELECT * FROM GuestUsers WHERE id = ?", [link.guest_id]);
    const fake = { guest, params: { id: link.stay_id }, ip: req.ip };
    const card = await walletCard(fake);
    const buf = W.applePass(card);
    if (!buf) throw C.httpError(404, "Apple Wallet isn't set up.");
    res.setHeader("Content-Type", "application/vnd.apple.pkpass");
    res.setHeader("Content-Disposition", 'attachment; filename="tapd-key.pkpass"');
    res.send(buf);
  }));

  // ── Sharing ─────────────────────────────────────────────────────────────────
  router.get("/users/lookup", requireGuest, requireVerified, wrap(async (req, res) => {
    if (req.guest.age_group !== "adult") throw C.httpError(403, "Only verified adults can share keys. Ask a parent or guardian to share theirs.");
    if (limiter.tooMany("lk|" + req.guest.id, 10, 60_000)) throw C.httpError(429, "Too many searches. Wait a minute and try again.");
    limiter.note("lk|" + req.guest.id);
    const username = String(req.query.username || "").trim().replace(/^@+/, "").toLowerCase();
    if (!C.validUsername(username)) throw C.httpError(400, "Enter a username like @jane_smith.");
    if (username === req.guest.username) throw C.httpError(400, "That's you. Search for someone else.");
    const u = await dbGet("SELECT name, username, age_group, id_status FROM GuestUsers WHERE username = ?", [username]);
    if (!u) throw C.httpError(404, `No Tapd account found for @${username}.`);
    res.json(u);
  }));

  router.post("/stays/:id/share", requireGuest, requireVerified, wrap(async (req, res) => {
    const { s, kind } = await accessibleStay(req.guest.id, req.params.id);
    if (kind !== "mine") throw C.httpError(403, "Only the person who booked can share this key.");
    if (req.guest.age_group !== "adult") throw C.httpError(403, "Only verified adults can share keys.");
    if (s.approval !== "approved") throw C.httpError(409, "You can share once the hotel approves your stay.");
    if (stateOf(s) === "ended") throw C.httpError(409, "This stay is over.");
    const username = String((req.body || {}).username || "").trim().replace(/^@+/, "").toLowerCase();
    const target = C.validUsername(username) ? await dbGet("SELECT id, name, username FROM GuestUsers WHERE username = ?", [username]) : null;
    if (!target) throw C.httpError(404, `No Tapd account found for @${username}.`);
    if (target.id === req.guest.id) throw C.httpError(400, "You can't share a key with yourself.");
    try {
      const info = await dbRun("INSERT INTO GuestShares (stay_id, from_guest, to_guest) VALUES (?, ?, ?)", [s.id, req.guest.id, target.id]);
      res.status(201).json({ id: info.lastID, name: target.name, username: target.username });
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) throw C.httpError(409, `You already shared this key with @${target.username}.`);
      throw e;
    }
  }));

  router.get("/stays/:id/shares", requireGuest, requireVerified, wrap(async (req, res) => {
    const { s, kind } = await accessibleStay(req.guest.id, req.params.id);
    if (kind !== "mine") throw C.httpError(403, "Only the person who booked can see who has this key.");
    const rows = await dbAll(
      `SELECT sh.id, g.name, g.username, g.age_group FROM GuestShares sh JOIN GuestUsers g ON g.id = sh.to_guest WHERE sh.stay_id = ? ORDER BY sh.id`, [s.id]);
    res.json(rows);
  }));

  router.delete("/stays/:id/shares/:shareId", requireGuest, requireVerified, wrap(async (req, res) => {
    const { s, kind } = await accessibleStay(req.guest.id, req.params.id);
    if (kind !== "mine") throw C.httpError(403, "Only the person who booked can remove people.");
    const info = await dbRun("DELETE FROM GuestShares WHERE id = ? AND stay_id = ?", [req.params.shareId, s.id]);
    if (!info.changes) throw C.httpError(404, "That person isn't on this key.");
    // New key version: every older copy of the key stops working right away.
    await dbRun("UPDATE GuestStays SET key_version = key_version + 1 WHERE id = ?", [s.id]);
    const old = await dbAll("SELECT id, token_hash FROM ActiveTokens WHERE reservation_id = ?", [s.reservation_id]);
    for (const t of old) {
      await dbRun("DELETE FROM ActiveTokens WHERE id = ?", [t.id]);
      await logEvent("token_revoked", s.hotel_id, { token_hash: t.token_hash, room_number: s.room_number, reservation_id: s.reservation_id, ip: req.ip, details: { trigger: "share_removed" } });
    }
    res.json({ ok: true });
  }));

  app.use(PREFIX, router);
  return { linkReservation, linkByEmail, migrate: (d, cb) => migrate(d, cb) };
}

module.exports = mount;
module.exports.migrate = migrate;
