"use strict";

/**
 * TAPD — Endpoint lockdown + website hosting + security headers
 * File: guard.js  (mounted from server.js, before the older routes)
 *
 * Every older endpoint now needs a hotel login or a hotel API key, and is limited
 * to that hotel's own data. The only public endpoints are:
 *   GET  /health            (basic status)
 *   POST /api/v1/tokens/verify   (what a door lock calls)
 * Creating hotels needs the operator key (TAPD_OPERATOR_KEY) or the admin tools.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const C = require("./common");

const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' https://api.emailjs.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const SAFE_FILE = /\.(html|css|js|svg|png|jpe?g|webp|ico|woff2?|txt|webmanifest)$/i;

function mount(app, deps, adminApi) {
  const { dbRun, dbGet, dbAll, hashToken, config } = deps;
  const PREFIX = config.SERVER.apiPrefix;
  const limiter = C.makeLimiter();
  const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
  const VERIFY_LIMIT = parseInt(process.env.TAPD_VERIFY_LIMIT, 10) || 600;

  app.disable("x-powered-by");

  // Security headers on everything
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (req.path.startsWith(PREFIX)) res.setHeader("Cache-Control", "no-store");
    next();
  });

  // ── Website files (the tapd-site folder next to tapd-backend) ───────────────
  const siteDir = process.env.TAPD_SITE_DIR || path.resolve(__dirname, "..", "tapd-site");
  const fallback = path.join(__dirname, "public");
  const dir = fs.existsSync(siteDir) ? siteDir : fs.existsSync(fallback) ? fallback : null;
  // When the backend serves the pages, point them at this same server (any port, any host).
  app.get("/assets/config.js", (req, res) => {
    res.type("application/javascript").setHeader("Cache-Control", "no-store");
    res.send(`window.TAPD_API_BASE = ${JSON.stringify(`${req.protocol}://${req.get("host")}`)};\n`);
  });
  if (dir) {
    app.use((req, res, next) => {
      if (req.path.startsWith(PREFIX) || req.path === "/health") return next();
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      if (/\.[a-z0-9]+$/i.test(req.path) && !SAFE_FILE.test(req.path)) return res.status(404).type("text").send("Not found");
      res.setHeader("Content-Security-Policy", PAGE_CSP);
      next();
    });
    app.use(express.static(dir, { extensions: ["html"], index: "index.html", dotfiles: "ignore" }));
    console.log(`[tapd] Website              → http://localhost:${config.SERVER.port}/   (from ${dir})`);
  } else {
    console.log("[tapd] No tapd-site folder found next to tapd-backend, so the website isn't served here.");
  }

  // ── Who is calling? ─────────────────────────────────────────────────────────
  async function authenticate(req) {
    const opKey = process.env.TAPD_OPERATOR_KEY;
    const op = req.headers["x-operator-key"];
    if (opKey && opKey.length >= 24 && typeof op === "string" && C.safeEqual(op, opKey)) return { operator: true };
    const key = req.headers["x-api-key"];
    if (typeof key === "string" && key.length >= 20 && key.length <= 100) {
      const h = await dbGet("SELECT id FROM Hotels WHERE api_key = ?", [key]);
      if (h) return { hotelId: h.id };
    }
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || "");
    if (m) {
      const row = await dbGet(
        `SELECT a.hotel_id, a.status, s.expires_at FROM AdminSessions s JOIN AdminUsers a ON a.id = s.admin_id WHERE s.token_hash = ?`, [hashToken(m[1])]);
      if (row && row.status === "approved" && row.hotel_id && new Date(row.expires_at) > new Date()) return { hotelId: row.hotel_id };
    }
    return null;
  }

  const deny = (res, status, msg) => res.status(status).json({ error: msg });
  const hotelRow = (r) => ({ id: r.id, name: r.name, address: r.address, city: r.city, country: r.country, created_at: r.created_at });

  app.use(PREFIX, wrap(async (req, res, next) => {
    const p = req.path, method = req.method;
    if (/^\/(admin|guest)(\/|$)/.test(p)) return next(); // these have their own login

    // Public: door locks call this
    if (method === "POST" && p === "/tokens/verify") {
      const ip = req.ip || "x";
      if (limiter.tooMany("vf|" + ip, VERIFY_LIMIT, 60_000)) return deny(res, 429, "Too many requests.");
      limiter.note("vf|" + ip);
      return next();
    }

    const ip = req.ip || "x";
    if (limiter.tooMany("auth|" + ip, 40, 900_000)) return deny(res, 429, "Too many failed attempts. Try again later.");
    const auth = await authenticate(req);
    if (!auth) { limiter.note("auth|" + ip); return deny(res, 401, "Sign in or send a hotel API key."); }

    // Hotels
    if (p === "/hotels") {
      if (method === "POST") return auth.operator ? next() : deny(res, 403, "Creating hotels needs the Tapd operator key.");
      if (method === "GET") {
        const rows = auth.operator ? await dbAll("SELECT * FROM Hotels ORDER BY id") : await dbAll("SELECT * FROM Hotels WHERE id = ?", [auth.hotelId]);
        return res.json(rows.map(hotelRow));
      }
    }
    if (auth.operator) return deny(res, 403, "Use a hotel login or hotel API key for this.");
    const hid = auth.hotelId;
    const owns = async (sql, params) => !!(await dbGet(sql, params));

    let m = /^\/hotels\/(\d+)(\/.*)?$/.exec(p);
    if (m) {
      if (Number(m[1]) !== hid) return deny(res, 403, "Not allowed for this hotel.");
      if (!m[2] && method === "GET") {
        const row = await dbGet("SELECT * FROM Hotels WHERE id = ?", [hid]);
        return row ? res.json(hotelRow(row)) : deny(res, 404, "Hotel not found");
      }
      if (/^\/(rooms|staff|master-keys)$/.test(m[2] || "") && (method === "GET" || method === "POST")) return next();
      return deny(res, 404, "Not found");
    }

    if (p === "/reservations") {
      if (method === "POST") {
        const b = req.body || {};
        if (Number(b.hotel_id) !== hid || !(await owns("SELECT id FROM Rooms WHERE id = ? AND hotel_id = ?", [b.room_id, hid]))) return deny(res, 403, "Not allowed for this hotel.");
        return next();
      }
      if (method === "GET") {
        const roomId = req.query.room_id;
        if (roomId && !(await owns("SELECT id FROM Rooms WHERE id = ? AND hotel_id = ?", [roomId, hid]))) return deny(res, 403, "Not allowed for this hotel.");
        const rows = await dbAll(
          `SELECT * FROM Reservations WHERE hotel_id = ? ${roomId ? "AND room_id = ?" : ""} ORDER BY check_in DESC LIMIT 500`,
          roomId ? [hid, roomId] : [hid]);
        return res.json(rows);
      }
    }
    m = /^\/reservations\/(\d+)\/status$/.exec(p);
    if (m && method === "PATCH") {
      return (await owns("SELECT id FROM Reservations WHERE id = ? AND hotel_id = ?", [m[1], hid])) ? next() : deny(res, 404, "Reservation not found");
    }

    if (p === "/tokens/issue" && method === "POST") {
      const b = req.body || {};
      if (!(await owns("SELECT id FROM Rooms WHERE id = ? AND hotel_id = ?", [b.room_id, hid]))) return deny(res, 403, "Not allowed for this hotel.");
      if (b.reservation_id && !(await owns("SELECT id FROM Reservations WHERE id = ? AND hotel_id = ?", [b.reservation_id, hid]))) return deny(res, 403, "Not allowed for this hotel.");
      return next();
    }
    if (p === "/tokens" && method === "GET") {
      const rows = await dbAll(
        `SELECT t.id, t.room_id, t.reservation_id, t.room_number, substr(t.token_hash,1,8)||'...'||substr(t.token_hash,-8) AS token_hash_preview,
                t.expires_at, t.last_verified_at, t.created_at
         FROM ActiveTokens t JOIN Rooms r ON r.id = t.room_id WHERE r.hotel_id = ? AND t.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY t.expires_at`, [hid]);
      return res.json(rows);
    }
    m = /^\/tokens\/([a-f0-9]{64})$/.exec(p);
    if (m && method === "DELETE") {
      return (await owns("SELECT t.id FROM ActiveTokens t JOIN Rooms r ON r.id = t.room_id WHERE t.token_hash = ? AND r.hotel_id = ?", [m[1], hid])) ? next() : deny(res, 404, "Token not found");
    }

    m = /^\/staff\/(\d+)\/deactivate$/.exec(p);
    if (m && method === "PATCH") {
      return (await owns("SELECT id FROM StaffMembers WHERE id = ? AND hotel_id = ?", [m[1], hid])) ? next() : deny(res, 404, "Staff member not found");
    }
    m = /^\/master-keys\/(\d+)$/.exec(p);
    if (m && method === "DELETE") {
      return (await owns("SELECT id FROM MasterKeys WHERE id = ? AND hotel_id = ?", [m[1], hid])) ? next() : deny(res, 404, "Master key not found");
    }

    if (p === "/pms/webhook" && method === "POST") {
      const r = (req.body || {}).reservation;
      if (!r || Number(r.hotel_id) !== hid) return deny(res, 403, "Not allowed for this hotel.");
      return next();
    }

    // Activity log (scoped to this hotel)
    if (method === "GET" && adminApi && adminApi.hotelEvents) {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 1000);
      const strip = (list) => list.map(({ h, ...e }) => e);
      if (p === "/audit") return res.json(strip(await adminApi.hotelEvents(hid, { limit })));
      m = /^\/audit\/room\/([^/]{1,20})$/.exec(p);
      if (m) return res.json(strip(await adminApi.hotelEvents(hid, { limit, room: decodeURIComponent(m[1]) })));
      m = /^\/audit\/hotel\/(\d+)$/.exec(p);
      if (m) return Number(m[1]) === hid ? res.json(strip(await adminApi.hotelEvents(hid, { limit }))) : deny(res, 403, "Not allowed for this hotel.");
    }

    return deny(res, 404, "Not found");
  }));
}

module.exports = mount;
