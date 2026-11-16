"use strict";
/** Shared helpers for the Tapd guest and security modules. */
const crypto = require("crypto");
const util = require("util");
const scrypt = util.promisify(crypto.scrypt);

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
function isTime(s) {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
function parseJson(s, fallback) {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}
function sha256(s) {
  return crypto.createHash("sha256").update(s, "utf8").digest("hex");
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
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

/** Guest password rule: 8+ characters with a special character. */
function validGuestPassword(pw) {
  return typeof pw === "string" && pw.length >= 8 && pw.length <= 128 && /[^A-Za-z0-9\s]/.test(pw);
}
function validUsername(u) {
  return typeof u === "string" && /^[a-z][a-z0-9_]{2,19}$/.test(u) &&
    !["admin", "administrator", "tapd", "support", "help", "root", "staff", "hotel", "security", "system", "moderator"].includes(u);
}

/** Small in-memory rate limiter. */
function makeLimiter() {
  const map = new Map();
  return {
    tooMany(key, max, windowMs) {
      const now = Date.now();
      const list = (map.get(key) || []).filter((t) => now - t < windowMs);
      map.set(key, list);
      return list.length >= max;
    },
    note(key) {
      const list = map.get(key) || [];
      list.push(Date.now());
      map.set(key, list);
    },
  };
}

/** CORS allow-list. Localhost and file:// are allowed outside production. */
function corsMiddleware() {
  const production = process.env.NODE_ENV === "production";
  const allowed = (process.env.TAPD_ALLOWED_ORIGINS || "https://tapd.netlify.app").split(",").map((s) => s.trim()).filter(Boolean);
  const localhostOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowed.includes(origin) || (!production && (localhostOrigin.test(origin) || origin === "null")))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Api-Key");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  };
}

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = {
  httpError, str, isEmail, isTime, parseJson, sha256, safeEqual,
  hashPassword, verifyPassword, DUMMY_HASH, validGuestPassword, validUsername,
  makeLimiter, corsMiddleware, localDate,
};
